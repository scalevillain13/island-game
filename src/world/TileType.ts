/**
 * All tile types that can appear on the island grid.
 * Add new members here (e.g. PATH, CLIFF, WATER_DEEP) as the world grows.
 */
export enum TileType {
  WATER = "WATER",
  SAND = "SAND",
  GRASS = "GRASS",
  FOREST = "FOREST",
  WOODS = "WOODS",
  ROCK = "ROCK",
  PATH = "PATH",
  STREAM = "STREAM",
}

/**
 * Data-driven walkability lookup. Adding a new TileType later just means
 * adding one line here — no code branches to update elsewhere.
 */
export const WALKABLE: Record<TileType, boolean> = {
  [TileType.WATER]: false,
  [TileType.SAND]: true,
  [TileType.GRASS]: true,
  [TileType.FOREST]: true,
  [TileType.WOODS]: true,
  [TileType.ROCK]: false,
  [TileType.PATH]: true,
  [TileType.STREAM]: true,
};

/**
 * Placeholder fill colors used when no real tileset texture is wired up for
 * a given tile type. Swapping a tile type over to a real texture later is a
 * one-line change in IslandMap.ts (see TILE_TEXTURE_PATHS there) — this map
 * only controls the fallback color rendering.
 */
export const TILE_COLOR: Record<TileType, number> = {
  [TileType.WATER]: 0x3a6ea5,
  [TileType.SAND]: 0xe0c68c,
  [TileType.GRASS]: 0x5fa85a,
  [TileType.FOREST]: 0x2f6b3a,
  [TileType.WOODS]: 0x245a32,
  [TileType.ROCK]: 0x7d7d7d,
  [TileType.PATH]: 0x7a5a3a,
  [TileType.STREAM]: 0x3aa0b4,
};

export function isWalkableTile(tile: TileType): boolean {
  return WALKABLE[tile];
}
