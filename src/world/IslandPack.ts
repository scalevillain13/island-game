import { Texture } from "pixi.js";
import { cropTexture, textureImageSource } from "../utils/helpers";

/**
 * Crops from the user-supplied `Tilemap+Sprites.png` (800×653).
 * Bounding boxes were measured by a connected-component scan of opaque
 * pixels — not guessed by eye. If the PNG is replaced, these numbers
 * will need to be re-measured.
 */
const TREE_CROP = { x: 548, y: 1, w: 87, h: 133 };
const TENT_CROP = { x: 424, y: 21, w: 78, h: 99 };
const LOG_CROP = { x: 425, y: 134, w: 65, h: 16 };
const FENCE_CROP = { x: 521, y: 69, w: 16, h: 64 };
const CRATE_CROP = { x: 544, y: 158, w: 32, h: 28 };

export interface SplitTree {
  /** Full-size overlay: only brown/trunk pixels. Same dimensions as the source crop. */
  trunk: Texture;
  /** Full-size overlay: only green/foliage pixels. Same dimensions as the source crop. */
  foliage: Texture;
  width: number;
  height: number;
  /**
   * Y in texture pixels of the foliage's rotation pivot, measured from the
   * TOP of the texture. Typically just above the trunk. Used so wind sway
   * rotates the canopy around the trunk join, not around the tree's feet.
   */
  foliagePivotY: number;
}

export interface IslandPackTextures {
  tent: Texture;
  crate: Texture;
  log: Texture;
  fence: Texture;
  tree?: SplitTree;
}

export interface CampfireLayers {
  /** Frame 0 — stones + logs. Never animated. */
  base: Texture;
  /** Flame-only overlays (frames 1–8 minus the static base). */
  flameFrames: Texture[];
  /** True when flame frames are overlays; false means they still include the pit. */
  flameIsOverlay: boolean;
}

/**
 * Builds all reusable crops from the island pack. Returns undefined if
 * the pack failed to load, so callers can fall back to older tileset props.
 */
export function buildIslandPack(base: Texture | undefined): IslandPackTextures | undefined {
  if (!base) return undefined;

  const tree = splitTreeCrop(base, TREE_CROP);
  if (!tree) {
    console.warn("[IslandPack] Tree split failed — trees will not be placed.");
  }

  return {
    tent: cropTexture(base, TENT_CROP.x, TENT_CROP.y, TENT_CROP.w, TENT_CROP.h),
    crate: cropTexture(base, CRATE_CROP.x, CRATE_CROP.y, CRATE_CROP.w, CRATE_CROP.h),
    log: cropTexture(base, LOG_CROP.x, LOG_CROP.y, LOG_CROP.w, LOG_CROP.h),
    fence: cropTexture(base, FENCE_CROP.x, FENCE_CROP.y, FENCE_CROP.w, FENCE_CROP.h),
    tree,
  };
}

/**
 * Splits CampFire.png (9×50×86) into a static pit and flame-only overlays
 * so the stones/logs never translate with the burn loop.
 */
export function buildCampfireLayers(sheet: Texture | undefined): CampfireLayers | undefined {
  if (!sheet) return undefined;
  const image = textureImageSource(sheet);
  const frameW = 50;
  const frameH = 86;
  const columns = 9;
  if (sheet.width < frameW * columns || sheet.height < frameH) return undefined;

  const frames: Texture[] = [];
  for (let col = 0; col < columns; col++) {
    frames.push(cropTexture(sheet, col * frameW, 0, frameW, frameH));
  }
  const base = frames[0]!;
  const fullFlames = frames.slice(1);
  if (!image || fullFlames.length === 0) {
    return { base, flameFrames: fullFlames.length > 0 ? fullFlames : [base], flameIsOverlay: false };
  }

  const overlays = extractFlameOverlays(image, frameW, frameH, columns);
  if (!overlays || overlays.length === 0) {
    return { base, flameFrames: fullFlames, flameIsOverlay: false };
  }
  return { base, flameFrames: overlays, flameIsOverlay: true };
}

function extractFlameOverlays(
  image: CanvasImageSource,
  frameW: number,
  frameH: number,
  columns: number,
): Texture[] | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = frameW * columns;
  canvas.height = frameH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;

  ctx.drawImage(image, 0, 0);
  const src = ctx.getImageData(0, 0, frameW * columns, frameH);
  const overlays: Texture[] = [];

  for (let col = 1; col < columns; col++) {
    const out = ctx.createImageData(frameW, frameH);
    for (let y = 0; y < frameH; y++) {
      for (let x = 0; x < frameW; x++) {
        const baseI = (y * frameW * columns + x) * 4;
        const frameI = (y * frameW * columns + col * frameW + x) * 4;
        const outI = (y * frameW + x) * 4;
        const a = src.data[frameI + 3]!;
        if (a < 16) continue;

        const dr = Math.abs(src.data[frameI]! - src.data[baseI]!);
        const dg = Math.abs(src.data[frameI + 1]! - src.data[baseI + 1]!);
        const db = Math.abs(src.data[frameI + 2]! - src.data[baseI + 2]!);
        const da = Math.abs(a - src.data[baseI + 3]!);
        // Keep pixels that changed vs the unlit pit — the flame and embers.
        if (dr + dg + db + da < 24) continue;

        out.data[outI] = src.data[frameI]!;
        out.data[outI + 1] = src.data[frameI + 1]!;
        out.data[outI + 2] = src.data[frameI + 2]!;
        out.data[outI + 3] = a;
      }
    }
    const flameCanvas = document.createElement("canvas");
    flameCanvas.width = frameW;
    flameCanvas.height = frameH;
    const flameCtx = flameCanvas.getContext("2d");
    if (!flameCtx) return undefined;
    flameCtx.putImageData(out, 0, 0);
    const texture = Texture.from(flameCanvas);
    texture.source.scaleMode = "nearest";
    texture.source.autoGenerateMipmaps = false;
    overlays.push(texture);
  }
  return overlays;
}

/**
 * Splits the packed tree into trunk vs foliage by colour: green-dominant
 * pixels become the canopy (the only layer that sways), everything else
 * opaque becomes the trunk (stays anchored). Both output textures keep
 * the original crop size so they overlay 1:1 when given the same anchor.
 */
export function splitTreeCrop(
  base: Texture,
  crop: { x: number; y: number; w: number; h: number },
): SplitTree | undefined {
  const image = textureImageSource(base);
  if (!image) return undefined;

  const canvas = document.createElement("canvas");
  canvas.width = crop.w;
  canvas.height = crop.h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;

  ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  const src = ctx.getImageData(0, 0, crop.w, crop.h);
  const trunkData = ctx.createImageData(crop.w, crop.h);
  const foliageData = ctx.createImageData(crop.w, crop.h);

  const foliageYs: number[] = [];
  for (let i = 0; i < src.data.length; i += 4) {
    const r = src.data[i]!;
    const g = src.data[i + 1]!;
    const b = src.data[i + 2]!;
    const a = src.data[i + 3]!;
    if (a < 16) continue;

    const pixelIndex = i / 4;
    const py = Math.floor(pixelIndex / crop.w);
    const isFoliage = g > r + 12 && g > b + 8 && g > 50;

    if (isFoliage) {
      foliageData.data[i] = r;
      foliageData.data[i + 1] = g;
      foliageData.data[i + 2] = b;
      foliageData.data[i + 3] = a;
      foliageYs.push(py);
    } else {
      trunkData.data[i] = r;
      trunkData.data[i + 1] = g;
      trunkData.data[i + 2] = b;
      trunkData.data[i + 3] = a;
    }
  }

  if (foliageYs.length < 8) return undefined;
  dilateFoliage(foliageData, crop.w, crop.h);
  fillFoliageHoles(foliageData, crop.w, crop.h);
  foliageYs.sort((a, b) => a - b);
  // Pivot near the bottom of the bulk canopy, ignoring stray low pixels.
  const foliagePivotY = foliageYs[Math.floor(foliageYs.length * 0.88)]!;

  const trunkCanvas = document.createElement("canvas");
  trunkCanvas.width = crop.w;
  trunkCanvas.height = crop.h;
  const trunkCtx = trunkCanvas.getContext("2d");
  const foliageCanvas = document.createElement("canvas");
  foliageCanvas.width = crop.w;
  foliageCanvas.height = crop.h;
  const foliageCtx = foliageCanvas.getContext("2d");
  if (!trunkCtx || !foliageCtx) return undefined;

  trunkCtx.putImageData(trunkData, 0, 0);
  foliageCtx.putImageData(foliageData, 0, 0);

  const trunk = Texture.from(trunkCanvas);
  const foliage = Texture.from(foliageCanvas);
  trunk.source.scaleMode = "nearest";
  foliage.source.scaleMode = "nearest";
  trunk.source.autoGenerateMipmaps = false;
  foliage.source.autoGenerateMipmaps = false;

  return {
    trunk,
    foliage,
    width: crop.w,
    height: crop.h,
    foliagePivotY,
  };
}

/**
 * Enclosed gaps inside the canopy (pixels not connected to the texture
 * border) get filled with the canopy colour so grass/sand doesn't show
 * through the leaves.
 */
function dilateFoliage(foliage: ImageData, width: number, height: number): void {
  const src = new Uint8ClampedArray(foliage.data);
  const data = foliage.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (src[i * 4 + 3]! >= 16) continue;
      let found = -1;
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (src[ni * 4 + 3]! >= 16) {
            found = ni;
            break;
          }
        }
      }
      if (found < 0) continue;
      data[i * 4] = src[found * 4]!;
      data[i * 4 + 1] = src[found * 4 + 1]!;
      data[i * 4 + 2] = src[found * 4 + 2]!;
      data[i * 4 + 3] = 255;
    }
  }
}

function fillFoliageHoles(foliage: ImageData, width: number, height: number): void {
  const data = foliage.data;
  const outside = new Uint8Array(width * height);
  const queue: number[] = [];

  const transparent = (i: number): boolean => data[i * 4 + 3]! < 16;
  const push = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (outside[i] || !transparent(i)) return;
    outside[i] = 1;
    queue.push(i);
  };

  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }

  while (queue.length > 0) {
    const i = queue.pop()!;
    const x = i % width;
    const y = (i / width) | 0;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }

  let ar = 0;
  let ag = 0;
  let ab = 0;
  let n = 0;
  for (let i = 0; i < width * height; i++) {
    const a = data[i * 4 + 3]!;
    if (a < 16) continue;
    ar += data[i * 4]!;
    ag += data[i * 4 + 1]!;
    ab += data[i * 4 + 2]!;
    n += 1;
  }
  if (n === 0) return;
  const fr = Math.round(ar / n);
  const fg = Math.round(ag / n);
  const fb = Math.round(ab / n);

  for (let i = 0; i < width * height; i++) {
    if (outside[i] || data[i * 4 + 3]! >= 16) continue;
    data[i * 4] = fr;
    data[i * 4 + 1] = fg;
    data[i * 4 + 2] = fb;
    data[i * 4 + 3] = 255;
  }
}
