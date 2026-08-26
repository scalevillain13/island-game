import { Texture } from "pixi.js";
import { cropTexture } from "../utils/helpers";
import { TILE_SIZE } from "../config/constants";

/**
 * Puny World overworld water doodads (16×16), used as a 4-neighbor autotile
 * for the island creek. Origin of the repeating 4-row block is (0, 160).
 */
const ORIGIN_Y = 160;
const VARIANT_STRIDE = 64;

type Mask = number;

function crop(base: Texture, x: number, y: number): Texture {
  return cropTexture(base, x, y, TILE_SIZE, TILE_SIZE);
}

/**
 * N=1 E=2 S=4 W=8. Values are [sheetX, rowY] inside one 64px-tall variant.
 * Missing junctions fall back to the closest straight/cross tile.
 */
const MASK_XY: Record<Mask, [number, number]> = {
  0: [0, 0],
  1: [0, 32],
  2: [16, 0],
  3: [16, 0],
  4: [0, 0],
  5: [0, 16],
  6: [16, 16],
  7: [16, 16],
  8: [48, 0],
  9: [48, 0],
  10: [32, 0],
  11: [32, 0],
  12: [48, 16],
  13: [48, 16],
  14: [32, 16],
  15: [32, 16],
};

export interface StreamTextureSet {
  pick(n: boolean, e: boolean, s: boolean, w: boolean, variant: number): Texture;
}

export function buildStreamTextures(base: Texture | undefined): StreamTextureSet | undefined {
  if (!base) return undefined;

  const cache = new Map<string, Texture>();
  const get = (sx: number, sy: number): Texture => {
    const key = `${sx},${sy}`;
    let tex = cache.get(key);
    if (!tex) {
      tex = crop(base, sx, sy);
      cache.set(key, tex);
    }
    return tex;
  };

  return {
    pick(n, e, s, w, variant) {
      const mask = (n ? 1 : 0) | (e ? 2 : 0) | (s ? 4 : 0) | (w ? 8 : 0);
      const pair = MASK_XY[mask] ?? MASK_XY[15]!;
      const yOff = ORIGIN_Y + (Math.abs(variant) % 4) * VARIANT_STRIDE;
      return get(pair[0], yOff + pair[1]);
    },
  };
}
