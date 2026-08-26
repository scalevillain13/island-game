import { Texture } from "pixi.js";
import { cropTexture } from "../utils/helpers";
import { TILE_SIZE } from "../config/constants";

/**
 * Crops from `top-down-grassland.png` (192×144, 16×16 cells).
 *
 * Grass/path use only cells scanned as crack-free (no blue-gray fissures).
 * Autotile edges and [16,96] cracked-earth are intentionally omitted.
 */
const GRASS_COORDS: ReadonlyArray<[number, number]> = [
  [32, 16],
  [112, 64],
  [128, 64],
];

/** Solid dirt interior — no rim/fissure autotile cells. */
const PATH_COORDS: ReadonlyArray<[number, number]> = [[80, 16]];

export interface GrasslandTextureSet {
  grassFill: Texture[];
  pathFill: Texture[];
}

export function buildGrasslandTextures(base: Texture | undefined): GrasslandTextureSet | undefined {
  if (!base) return undefined;

  return {
    grassFill: GRASS_COORDS.map(([x, y]) => cropTexture(base, x, y, TILE_SIZE, TILE_SIZE)),
    pathFill: PATH_COORDS.map(([x, y]) => cropTexture(base, x, y, TILE_SIZE, TILE_SIZE)),
  };
}
