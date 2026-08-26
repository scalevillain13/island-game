import { Rectangle, Texture } from "pixi.js";

/** Linear interpolation between a and b by factor t (0..1). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Clamp a value between min and max. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Frame-rate independent smoothing factor for lerp-based following.
 * `strength` is the "per 1/60s frame" lerp factor (e.g. CAMERA_LERP), and
 * `deltaMS` is the actual elapsed time since last frame. This keeps camera
 * smoothing feeling consistent regardless of frame rate.
 */
export function smoothFactor(strength: number, deltaMS: number): number {
  const framesElapsed = deltaMS / (1000 / 60);
  return 1 - Math.pow(1 - strength, framesElapsed);
}

/**
 * Slices a spritesheet texture into a 2D grid of sub-textures.
 * Returns frames[row][col]. Used to carve individual animation frames out
 * of a directional spritesheet (see entities/Player.ts).
 */
export function sliceGrid(
  baseTexture: Texture,
  frameWidth: number,
  frameHeight: number,
  columns: number,
  rows: number,
): Texture[][] {
  const frames: Texture[][] = [];
  for (let row = 0; row < rows; row++) {
    const rowFrames: Texture[] = [];
    for (let col = 0; col < columns; col++) {
      const rect = new Rectangle(
        col * frameWidth,
        row * frameHeight,
        frameWidth,
        frameHeight,
      );
      rowFrames.push(
        new Texture({
          source: baseTexture.source,
          frame: rect,
        }),
      );
    }
    frames.push(rowFrames);
  }
  return frames;
}

/**
 * Crops an arbitrary pixel rectangle out of a texture. Unlike sliceGrid,
 * this doesn't assume a uniform grid — used for tilesets like
 * "Water and Island tiles.png" where individual reusable pieces sit at
 * irregular hand-picked coordinates (see world/TileTextures.ts).
 */
export function cropTexture(
  baseTexture: Texture,
  x: number,
  y: number,
  width: number,
  height: number,
): Texture {
  return new Texture({
    source: baseTexture.source,
    frame: new Rectangle(x, y, width, height),
  });
}

/**
 * Deterministic pseudo-random value in [0, 1) seeded by integer tile
 * coordinates (+ an optional salt to get independent streams from the same
 * tile, e.g. one for "which variant" and one for "should decorate"). Same
 * input always produces the same output, so map visuals never flicker or
 * change between renders/frames.
 */
export function hashTile(x: number, y: number, salt = 0): number {
  let h = x * 374761393 + y * 668265263 + salt * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  // Force unsigned 32-bit, then normalize to [0, 1).
  return (h >>> 0) / 4294967296;
}

/** Picks an element from `items` deterministically based on hashTile output. */
export function pickVariant<T>(items: readonly T[], x: number, y: number, salt = 0): T {
  const index = Math.floor(hashTile(x, y, salt) * items.length) % items.length;
  return items[index]!;
}

/** Underlying HTML image/canvas for a Pixi texture, if the source is CPU-readable. */
export function textureImageSource(texture: Texture): CanvasImageSource | undefined {
  const resource = texture.source.resource as unknown;
  if (
    resource instanceof HTMLImageElement ||
    resource instanceof HTMLCanvasElement ||
    resource instanceof ImageBitmap
  ) {
    return resource;
  }
  return undefined;
}

/**
 * Makes a corner-connected black matte transparent. Device pixels that are
 * merely dark stay; only the background blob reachable from the corners
 * is punched out.
 */
export function knockoutCornerBlack(base: Texture, threshold = 22): Texture {
  const source = textureImageSource(base);
  if (!source) return base;
  const width = Math.max(1, Math.round(base.width));
  const height = Math.max(1, Math.round(base.height));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return base;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const consider = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (seen[idx]) return;
    const i = idx * 4;
    if (data[i]! > threshold || data[i + 1]! > threshold || data[i + 2]! > threshold) return;
    seen[idx] = 1;
    stack.push(idx);
  };
  consider(0, 0);
  consider(width - 1, 0);
  consider(0, height - 1);
  consider(width - 1, height - 1);
  while (stack.length > 0) {
    const idx = stack.pop()!;
    data[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = (idx / width) | 0;
    consider(x + 1, y);
    consider(x - 1, y);
    consider(x, y + 1);
    consider(x, y - 1);
  }
  ctx.putImageData(img, 0, 0);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = "nearest";
  texture.source.autoGenerateMipmaps = false;
  return texture;
}
