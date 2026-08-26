import { Texture } from "pixi.js";
import { cropTexture, sliceGrid } from "../utils/helpers";
import { TILE_SIZE } from "../config/constants";

/**
 * Pixel coordinates of hand-picked, reusable 16x16 pieces inside
 * "Water and Island tiles.png" (384x144). This tileset is NOT a uniform
 * per-cell autotile set — it's a collection of whole pre-shaped island
 * chunks (baked-in coastline) plus a handful of standalone decoration
 * props. These coordinates were found by scanning the sheet in code for
 * fully-opaque, outline-free 16x16 cells (safe "flat interior" crops) and
 * for small transparent-background prop icons — not guessed by eye.
 *
 * See the chat/PR notes for the scan method. If you replace the tileset
 * PNG, these coordinates will need to be re-picked.
 */
const GRASS_FILL_COORDS: ReadonlyArray<[number, number]> = [
  [16, 16],
  [32, 16],
];

const SAND_FILL_COORDS: ReadonlyArray<[number, number]> = [
  [80, 0],
  [0, 64],
  [32, 80],
];

/** Flat (non-animated) water fallback, only used if water_anim.png fails to load. */
const WATER_FILL_COORD: [number, number] = [160, 0];

/** Larger, readable boulders — used for the few gatherable resource rocks. */
const RESOURCE_ROCK_COORDS: ReadonlyArray<[number, number]> = [
  [0, 96],
  [16, 96],
  [32, 112],
  [48, 128],
  [0, 128],
  [48, 96],
];

/** Smaller pebbles / ground stones — decorative only, never interactable. */
const PEBBLE_PROP_COORDS: ReadonlyArray<[number, number]> = [
  [32, 96],
  [16, 112],
  [16, 128],
  [32, 128],
  [0, 112],
  [48, 112],
];

const BUSH_PROP_COORDS: ReadonlyArray<[number, number]> = [
  [96, 96],
  [112, 96],
  [128, 96],
  [144, 96],
  [96, 112],
  [112, 112],
  [128, 112],
];

const LOG_PROP_COORDS: ReadonlyArray<[number, number]> = [
  [64, 96],
  [80, 96],
  [64, 112],
  [80, 112],
];

/** Short boards / driftwood fragments along beaches. */
const PLANK_PROP_COORDS: ReadonlyArray<[number, number]> = [
  [64, 128],
  [80, 128],
  [96, 128],
  [112, 128],
  [128, 128],
  [144, 128],
];

const BONE_PROP_COORDS: ReadonlyArray<[number, number]> = [
  [160, 112],
  [176, 112],
];

export interface TileTextureSet {
  grassFill: Texture[];
  sandFill: Texture[];
  waterFill: Texture;
  /**
   * 8-frame looping animation. Source: Sevarihk's "calm water" tile
   * (CC-BY 4.0 — see CREDITS.md), downsampled to 16x16 with a cross-dissolve
   * tween inserted between each of its 4 original frames for a smoother loop.
   */
  waterAnimFrames: Texture[] | undefined;
  rockProps: Texture[];
  pebbleProps: Texture[];
  bushProps: Texture[];
  logProps: Texture[];
  plankProps: Texture[];
  boneProps: Texture[];
  /** First log, kept for HUD / callers that want a single wood icon. */
  logProp: Texture;
}

function cropAll(base: Texture, coords: ReadonlyArray<[number, number]>): Texture[] {
  return coords.map(([x, y]) => cropTexture(base, x, y, TILE_SIZE, TILE_SIZE));
}

/**
 * Builds all tile/decoration textures from the raw tileset + water
 * animation strip. Returns undefined fields where a source texture failed
 * to load, so callers can fall back to flat colors (see TileType.TILE_COLOR).
 */
export function buildTileTextureSet(
  tilesetBase: Texture | undefined,
  waterAnimBase: Texture | undefined,
): TileTextureSet | undefined {
  if (!tilesetBase) return undefined;

  // 8 frames: 4 real frames recovered from the pack's preview GIF, interleaved
  // with a cross-dissolve "tween" frame between each pair for a smoother loop.
  const waterAnimFrames = waterAnimBase
    ? sliceGrid(waterAnimBase, TILE_SIZE, TILE_SIZE, 8, 1)[0]
    : undefined;

  return {
    grassFill: cropAll(tilesetBase, GRASS_FILL_COORDS),
    sandFill: cropAll(tilesetBase, SAND_FILL_COORDS),
    waterFill: cropTexture(tilesetBase, WATER_FILL_COORD[0], WATER_FILL_COORD[1], TILE_SIZE, TILE_SIZE),
    waterAnimFrames,
    rockProps: cropAll(tilesetBase, RESOURCE_ROCK_COORDS),
    pebbleProps: cropAll(tilesetBase, PEBBLE_PROP_COORDS),
    bushProps: cropAll(tilesetBase, BUSH_PROP_COORDS),
    logProps: cropAll(tilesetBase, LOG_PROP_COORDS),
    plankProps: cropAll(tilesetBase, PLANK_PROP_COORDS),
    boneProps: cropAll(tilesetBase, BONE_PROP_COORDS),
    logProp: cropTexture(tilesetBase, LOG_PROP_COORDS[0]![0], LOG_PROP_COORDS[0]![1], TILE_SIZE, TILE_SIZE),
  };
}
