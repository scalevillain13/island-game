import { Texture } from "pixi.js";
import { cropTexture } from "../utils/helpers";
import { TILE_SIZE } from "../config/constants";

/**
 * Crops from `top-down-grassland.png` (192×144, 16×16 cells).
 *
 * Grass: interior variants only — no cracked-earth cell [16,96].
 * Paths: dirt/grass rim tiles for visual detail (never the crack cell).
 */
const GRASS_COORDS: ReadonlyArray<[number, number]> = [
  [32, 16],
  [0, 64],
  [16, 64],
  [32, 64],
  [112, 64],
  [128, 64],
  [0, 80],
  [32, 80],
  [112, 80],
  [128, 80],
  [144, 16],
  [160, 16],
];

/** Rim + fill pieces — detailed trails; [16,96] crack tile intentionally omitted. */
const PATH_COORDS: ReadonlyArray<[number, number]> = [
  [80, 0],
  [64, 16],
  [80, 32],
  [96, 16],
  [80, 16],
];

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
