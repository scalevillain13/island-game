import { IslandMap } from "./IslandMap";
import { isWalkableTile } from "./TileType";

/**
 * A boolean walkable grid derived from the IslandMap's tile data.
 * Kept separate from IslandMap so collision logic doesn't need to know
 * anything about rendering, and so it could later be rebuilt from a
 * different source (e.g. a Tiled "collision" layer) without touching
 * rendering code.
 */
export class CollisionGrid {
  private walkable: boolean[][];
  private readonly widthTiles: number;
  private readonly heightTiles: number;

  constructor(map: IslandMap) {
    this.widthTiles = map.widthTiles;
    this.heightTiles = map.heightTiles;
    this.walkable = [];

    for (let y = 0; y < this.heightTiles; y++) {
      const row: boolean[] = [];
      for (let x = 0; x < this.widthTiles; x++) {
        row.push(isWalkableTile(map.getTileAt(x, y)));
      }
      this.walkable.push(row);
    }
  }

  /** Returns true if the given tile coordinate can be walked on. Out-of-bounds is always blocked. */
  public isWalkable(tileX: number, tileY: number): boolean {
    if (tileY < 0 || tileY >= this.heightTiles || tileX < 0 || tileX >= this.widthTiles) {
      return false;
    }
    return this.walkable[tileY]![tileX]!;
  }

  /**
   * Marks a single tile blocked or walkable without rebuilding the grid.
   * Used by standing trees so collision stays pinned to the tile while
   * foliage sways, then clears once the tree is fully harvested.
   */
  public setBlocked(tileX: number, tileY: number, blocked: boolean): void {
    if (tileY < 0 || tileY >= this.heightTiles || tileX < 0 || tileX >= this.widthTiles) return;
    this.walkable[tileY]![tileX] = !blocked;
  }
}
