import { Container, Graphics, Renderer, Sprite, Texture, TilingSprite } from "pixi.js";
import { MAP_HEIGHT_TILES, MAP_WIDTH_TILES, TILE_SIZE } from "../config/constants";
import { hashTile, pickVariant, clamp } from "../utils/helpers";
import { TILE_COLOR, TileType } from "./TileType";
import { AssetLoader } from "../core/AssetLoader";
import { buildTileTextureSet, TileTextureSet } from "./TileTextures";
import { buildMountainTextures } from "./ProceduralNature";
import { IslandPackTextures } from "./IslandPack";
import { NaturePackTextures } from "./NaturePack";
import { buildGrasslandTextures, GrasslandTextureSet } from "./GrasslandTextures";
import { buildStreamTextures, StreamTextureSet } from "./StreamTextures";

/** How often the water animation advances to its next frame (8-frame loop, so this stays smooth). */
const WATER_FRAME_INTERVAL_MS = 100;

/** Chance (0..1) that a walkable tile gets a decoration. Biome methods scale this. */
const DECORATION_CHANCE_GRASS = 0.07;
const DECORATION_CHANCE_FOREST = 0.09;
const DECORATION_CHANCE_SAND = 0.05;

const GROUND_CHUNK_TILES = 16;
const VIEW_CHUNK_PAD = 2;

/**
 * Gentle rotation "wind sway" applied to bush-like foliage sprites
 * (decorations + forest canopies). These sprites deliberately do NOT get
 * `roundPixels = true` (see render()/renderTerrainProp() below) — rotating
 * a pixel-snapped sprite causes visible stair-step jitter frame to frame,
 * since the renderer would round its transform to the nearest device pixel
 * every frame at a slightly different angle. Leaving them unrounded makes
 * the rotation read as smooth instead.
 */
const SWAY_SPEED = 0.0016; // radians per ms
const SWAY_AMPLITUDE = 0.04; // radians — subtle, not cartoonish

/** Random salts so different hashTile() calls on the same tile coordinate don't correlate. */
const SALT_VARIANT = 1;
const SALT_DECO_CHANCE = 2;
const SALT_DECO_KIND = 3;
const SALT_DECO_SIZE = 4;
const SALT_SWAY_PHASE = 5;
const SALT_OVERLAY_VARIANT = 11;
const SALT_OVERLAY_SCALE = 12;
const SALT_DECO_FLIP = 13;

interface WoodlandSpec {
  x: number;
  y: number;
  radius: number;
  core: number;
  style: "dense" | "open";
}

interface Patch {
  dx: number;
  dy: number;
  radius: number;
}

interface GroundChunk {
  container: Container;
}

interface SwayingSprite {
  sprite: Sprite;
  phase: number;
}

export interface WorldView {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Procedurally generates and renders the island grid.
 *
 * The generation algorithm lives entirely in `generateGrid()`. To swap it
 * for hand-authored data later (e.g. a Tiled JSON export), replace the body
 * of that method with a loader and keep the rest of the class (rendering,
 * coordinate helpers, tile lookup) untouched.
 *
 * Rendering is split into two layers with different sorting behavior:
 *  - `groundLayer`: streamed 16×16-tile chunks around the camera. Open ocean
 *    is the renderer background (no sprite per water tile). Shore water,
 *    beach sand, grass, paths, and rock floors are painted on demand.
 *    Every sprite here gets `roundPixels = true` for crisp tiling.
 *  - `decorations`: sparse scattered props (bushes, pebbles, driftwood)
 *    AND the tall mountain outcrops on ROCK tiles (see renderTerrainProp()
 *    and world/ProceduralNature.ts). These are exposed as a plain array
 *    (not their own Container) so the caller (Game.ts) can add them as
 *    siblings of the player inside one shared Y-sortable container —
 *    mountains are tall enough that the player needs to be able to walk in
 *    front of or behind them correctly.
 *
 *  NOTE: FOREST tiles are walkable ground here but do NOT get a decorative
 *  tree drawn by this class anymore — every forest tile's actual tree (with
 *  a real trunk, gatherable for wood) is placed by world/ResourceManager.ts
 *  instead, so there's exactly one tree per tile rather than a
 *  non-interactive decoration duplicated underneath a gatherable one.
 */
export class IslandMap {
  public readonly widthTiles: number;
  public readonly heightTiles: number;

  /** Flat base tile layer. Add this to the world container behind everything else. */
  public readonly groundLayer = new Container();

  /** Sparse decoration props + tall forest/rock terrain props. Add these into the same sortable container as the player. */
  public readonly decorations: Sprite[] = [];

  private grid: TileType[][];
  private textures: TileTextureSet | undefined;
  private grassland: GrasslandTextureSet | undefined;
  private streamTextures: StreamTextureSet | undefined;
  private oceanFill: TilingSprite | undefined;
  private readonly mountainTextures: Texture[];
  private readonly pack: IslandPackTextures | undefined;
  private readonly nature: NaturePackTextures | undefined;
  private readonly chunks = new Map<string, GroundChunk>();
  private readonly activeChunkKeys = new Set<string>();

  /** Dense woodland biome center, in tile coordinates (northwest story forest). */
  public woodlandCenter = { x: 0, y: 0 };
  public woodlandRadius = 0;
  private woodlands: WoodlandSpec[] = [];
  private readonly streamTiles: Array<{ x: number; y: number }> = [];

  /** Tile coordinate of the "cave mouth" decoration, or null if no rock patch was placed. */
  private caveTile: { x: number; y: number } | null = null;
  private caveMouth: Graphics | null = null;

  private waterAnimTimer = 0;
  private waterFrameIndex = 0;

  /** Bush-like sprites (decoration + forest canopy) that get a subtle idle sway. */
  private swayingSprites: SwayingSprite[] = [];
  private swayTimer = 0;

  constructor(
    renderer: Renderer,
    pack?: IslandPackTextures,
    nature?: NaturePackTextures,
    widthTiles = MAP_WIDTH_TILES,
    heightTiles = MAP_HEIGHT_TILES,
  ) {
    this.widthTiles = widthTiles;
    this.heightTiles = heightTiles;
    this.pack = pack;
    this.nature = nature;
    this.grid = this.generateGrid(widthTiles, heightTiles);
    this.mountainTextures = buildMountainTextures(renderer);

    this.textures = buildTileTextureSet(AssetLoader.get("tileset"), AssetLoader.get("waterAnim"));
    this.grassland = buildGrasslandTextures(AssetLoader.get("grassland"));
    this.streamTextures = buildStreamTextures(AssetLoader.get("punyworld"));
    if (!this.textures) {
      console.warn("[IslandMap] Tileset texture missing, falling back to flat colored tiles.");
    }

    this.paintOcean();
    this.renderStaticProps();
    this.scatterDecorations();
  }

  private paintOcean(): void {
    const waterTex = this.textures?.waterAnimFrames?.[0] ?? this.textures?.waterFill;
    if (!waterTex) return;
    this.oceanFill = new TilingSprite({
      texture: waterTex,
      width: this.pixelWidth,
      height: this.pixelHeight,
      roundPixels: true,
    });
    this.groundLayer.addChild(this.oceanFill);
  }

  /**
   * Radial-mask island generation: distance from center determines the
   * base terrain band (water -> sand -> grass), then several forest
   * ("woods") and rock ("mountain") patches are scattered around the
   * interior at deterministic pseudo-random positions/sizes — not just two
   * fixed blobs — so the island reads as more varied terrain. One rock
   * patch additionally gets a "cave mouth" decoration (see renderCave()).
   *
   * TODO(map authoring): replace this function's body with a loader for a
   * hand-authored Tiled JSON export once the world design is locked in.
   * Keep the same return type (TileType[][]) and nothing else needs to change.
   */
  private generateGrid(width: number, height: number): TileType[][] {
    const grid: TileType[][] = [];

    const centerX = width / 2;
    const centerY = height / 2;
    const maxRadius = Math.min(width, height) / 2;

    for (let y = 0; y < height; y++) {
      const row: TileType[] = [];
      for (let x = 0; x < width; x++) {
        const dx = x - centerX;
        const dy = y - centerY;
        const angle = Math.atan2(dy, dx);
        const wobble = 0.07 * Math.sin(angle * 5) + 0.04 * Math.sin(angle * 9 + 1.3);
        const distance = Math.sqrt(dx * dx + dy * dy) / maxRadius - wobble;

        // Water → thin beach → grass interior. No inland sand.
        if (distance > 0.93) row.push(TileType.WATER);
        else if (distance > 0.88) row.push(TileType.SAND);
        else row.push(TileType.GRASS);
      }
      grid.push(row);
    }

    // Forest across the whole interior via low-frequency noise, with meadows.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (grid[y]![x] !== TileType.GRASS) continue;
        const dx = x - centerX;
        const dy = y - centerY;
        if (dx * dx + dy * dy < 14 * 14) continue; // camp meadow

        const n =
          hashTile(Math.floor(x / 10), Math.floor(y / 10), 101) * 0.62 +
          hashTile(Math.floor(x / 4), Math.floor(y / 4), 202) * 0.38;
        if (n > 0.34) grid[y]![x] = TileType.FOREST;
      }
    }

    const rockPatches = this.computePatchLayout(8, 0.18, 0.7, 0.05, 0.1, 307, maxRadius);
    for (const p of rockPatches) {
      this.carveInteriorPatch(grid, TileType.ROCK, centerX + p.dx, centerY + p.dy, p.radius);
    }

    const mainRock = rockPatches[0];
    if (mainRock) {
      const tileX = Math.round(centerX + mainRock.dx);
      const tileY = Math.round(centerY + mainRock.dy);
      if (grid[tileY]?.[tileX] === TileType.ROCK) {
        this.caveTile = { x: tileX, y: tileY };
      }
    }

    this.stampWoodlands(grid, centerX, centerY, maxRadius);
    this.carveOpenWoodlandClearings(grid);
    this.carveFootpaths(grid, Math.round(centerX), Math.round(centerY));
    this.carveStream(grid, Math.round(centerX), Math.round(centerY), maxRadius);
    return grid;
  }

  /**
   * Northwest dense canopy (story forest) plus a more open southeast woodland
   * and a couple of smaller groves. Outer rings stay FOREST so scatter trees
   * still form a visible edge.
   */
  private stampWoodlands(grid: TileType[][], centerX: number, centerY: number, maxRadius: number): void {
    this.woodlands = [
      {
        x: centerX - 0.36 * maxRadius,
        y: centerY - 0.3 * maxRadius,
        radius: 0.4 * maxRadius,
        core: 0.88,
        style: "dense",
      },
      {
        x: centerX + 0.38 * maxRadius,
        y: centerY + 0.32 * maxRadius,
        radius: 0.31 * maxRadius,
        core: 0.62,
        style: "open",
      },
      {
        x: centerX + 0.1 * maxRadius,
        y: centerY - 0.06 * maxRadius,
        radius: 0.1 * maxRadius,
        core: 0.6,
        style: "open",
      },
      {
        x: centerX - 0.08 * maxRadius,
        y: centerY + 0.24 * maxRadius,
        radius: 0.09 * maxRadius,
        core: 0.58,
        style: "open",
      },
    ];
    const nw = this.woodlands[0]!;
    this.woodlandCenter = { x: nw.x, y: nw.y };
    this.woodlandRadius = nw.radius;
    for (const spec of this.woodlands) this.stampOneWoodland(grid, spec, centerX, centerY);
  }

  /** Small irregular meadows inside the open woodlands only — never the NW dense forest. */
  private carveOpenWoodlandClearings(grid: TileType[][]): void {
    for (let s = 0; s < this.woodlands.length; s++) {
      const spec = this.woodlands[s]!;
      if (spec.style !== "open") continue;
      const holes = s === 1 ? 5 : 3;
      for (let i = 0; i < holes; i++) {
        const ang = hashTile(s, i, 741) * Math.PI * 2;
        const dist = spec.radius * (0.12 + hashTile(s, i, 742) * 0.62);
        const cx = Math.round(spec.x + Math.cos(ang) * dist);
        const cy = Math.round(spec.y + Math.sin(ang) * dist);
        const radius = 1.4 + hashTile(s, i, 743) * 2.6;
        const rCeil = Math.ceil(radius);
        for (let dy = -rCeil; dy <= rCeil; dy++) {
          for (let dx = -rCeil; dx <= rCeil; dx++) {
            const wobble = (hashTile(cx + dx, cy + dy, 744) - 0.5) * 0.9;
            if (dx * dx + dy * dy > (radius + wobble) * (radius + wobble)) continue;
            const row = grid[cy + dy];
            if (!row) continue;
            if (row[cx + dx] !== TileType.WOODS) continue;
            row[cx + dx] = TileType.GRASS;
          }
        }
      }
    }
  }

  private stampOneWoodland(
    grid: TileType[][],
    spec: WoodlandSpec,
    islandCenterX: number,
    islandCenterY: number,
  ): void {
    const height = grid.length;
    const width = grid[0]?.length ?? 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tile = grid[y]![x]!;
        if (tile === TileType.WATER || tile === TileType.SAND || tile === TileType.ROCK) continue;
        const campDx = x - islandCenterX;
        const campDy = y - islandCenterY;
        if (campDx * campDx + campDy * campDy < 16 * 16) continue;
        const dx = x - spec.x;
        const dy = y - spec.y;
        const angle = Math.atan2(dy, dx);
        const wobble =
          spec.style === "dense"
            ? 0.08 * Math.sin(angle * 4.2) + 0.05 * Math.sin(angle * 9.1 + 0.7)
            : 0.12 * Math.sin(angle * 3.1 + 1.4) + 0.07 * Math.sin(angle * 7.4 + 0.2);
        const dist = Math.sqrt(dx * dx + dy * dy) / spec.radius - wobble;
        if (dist > 1) continue;
        if (dist < spec.core) grid[y]![x] = TileType.WOODS;
        else if (tile === TileType.GRASS) grid[y]![x] = TileType.FOREST;
      }
    }
  }

  /** Dirt trails from camp toward beaches — only over grass/forest, never over water. */
  private carveFootpaths(grid: TileType[][], startX: number, startY: number): void {
    const dests: Array<{ x: number; y: number }> = [];
    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let i = 0; i < dirs.length; i++) {
      const [dx, dy] = dirs[i]!;
      const beach = this.findBeachInDirection(grid, startX, startY, dx, dy);
      if (beach) dests.push(beach);
    }
    dests.push({ x: startX + 72, y: startY - 38 });
    dests.push({ x: startX - 64, y: startY + 52 });
    dests.push({ x: startX + 40, y: startY + 70 });
    dests.push({ x: startX - 55, y: startY - 48 });
    dests.push({
      x: Math.round(this.woodlandCenter.x),
      y: Math.round(this.woodlandCenter.y),
    });
    dests.push({
      x: Math.round(this.woodlandCenter.x + 10),
      y: Math.round(this.woodlandCenter.y - 8),
    });
    dests.push({
      x: Math.round(this.woodlandCenter.x - 12),
      y: Math.round(this.woodlandCenter.y + 6),
    });
    dests.push({
      x: Math.round(this.woodlandCenter.x + 4),
      y: Math.round(this.woodlandCenter.y + 14),
    });
    const se = this.woodlands[1];
    if (se) {
      dests.push({ x: Math.round(se.x), y: Math.round(se.y) });
      dests.push({ x: Math.round(se.x - 8), y: Math.round(se.y + 6) });
    }

    for (let i = 0; i < dests.length; i++) {
      this.walkPath(grid, startX, startY, dests[i]!.x, dests[i]!.y, 400 + i);
    }
  }

  private findBeachInDirection(
    grid: TileType[][],
    startX: number,
    startY: number,
    dx: number,
    dy: number,
  ): { x: number; y: number } | null {
    let x = startX;
    let y = startY;
    for (let step = 0; step < Math.max(grid.length, grid[0]?.length ?? 0); step++) {
      x += dx;
      y += dy;
      const tile = grid[y]?.[x];
      if (tile === undefined || tile === TileType.WATER) return null;
      if (tile === TileType.SAND) return { x, y };
    }
    return null;
  }

  private walkPath(
    grid: TileType[][],
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    salt: number,
  ): void {
    let x = x0;
    let y = y0;
    for (let step = 0; step < 700; step++) {
      if (x === x1 && y === y1) break;
      const tile = grid[y]?.[x];
      if (tile === TileType.GRASS || tile === TileType.FOREST || tile === TileType.WOODS) {
        grid[y]![x] = TileType.PATH;
        // Keep woodland trails single-tile; only widen on open grass/forest.
        if (tile !== TileType.WOODS) {
          const side = hashTile(x, y, salt + 17);
          if (side < 0.22 && (grid[y]?.[x + 1] === TileType.GRASS || grid[y]?.[x + 1] === TileType.FOREST)) {
            grid[y]![x + 1] = TileType.PATH;
          } else if (side < 0.4 && (grid[y + 1]?.[x] === TileType.GRASS || grid[y + 1]?.[x] === TileType.FOREST)) {
            grid[y + 1]![x] = TileType.PATH;
          }
        }
      }
      const jitter = hashTile(x, y, salt);
      if (jitter < 0.22 && x !== x1) x += x1 > x ? 1 : -1;
      else if (jitter < 0.44 && y !== y1) y += y1 > y ? 1 : -1;
      else if (Math.abs(x1 - x) >= Math.abs(y1 - y) && x !== x1) x += x1 > x ? 1 : -1;
      else if (y !== y1) y += y1 > y ? 1 : -1;
      else if (x !== x1) x += x1 > x ? 1 : -1;
    }
  }

  /**
   * Winding shallow creek from the NW woods down toward the southeast coast.
   * Walkable on purpose — no crossing mechanic.
   */
  private carveStream(grid: TileType[][], campX: number, campY: number, maxRadius: number): void {
    this.streamTiles.length = 0;
    const startX = Math.round(this.woodlandCenter.x + 8);
    const startY = Math.round(this.woodlandCenter.y + this.woodlandRadius * 0.55);
    const mouth = this.findStreamMouth(grid, campX, campY, maxRadius);
    const poolX = Math.round(campX + 0.18 * maxRadius);
    const poolY = Math.round(campY + 0.12 * maxRadius);
    const bend1x = Math.round(startX + (poolX - startX) * 0.42 - 0.07 * maxRadius);
    const bend1y = Math.round(startY + (poolY - startY) * 0.38 + 0.05 * maxRadius);
    const bend2x = Math.round(poolX + (mouth.x - poolX) * 0.45 + 0.06 * maxRadius);
    const bend2y = Math.round(poolY + (mouth.y - poolY) * 0.4 - 0.04 * maxRadius);

    this.walkStream(grid, startX, startY, bend1x, bend1y, campX, campY, 811, false);
    this.walkStream(grid, bend1x, bend1y, poolX, poolY, campX, campY, 817, true);
    this.paintStreamPool(grid, poolX, poolY, campX, campY, 3);
    this.walkStream(grid, poolX, poolY, bend2x, bend2y, campX, campY, 823, true);
    this.walkStream(grid, bend2x, bend2y, mouth.x, mouth.y, campX, campY, 829, true);
    this.carveExtraStreams(grid, campX, campY, maxRadius);

    const height = grid.length;
    const width = grid[0]?.length ?? 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (grid[y]![x] === TileType.STREAM) this.streamTiles.push({ x, y });
      }
    }
  }

  private findStreamMouth(
    grid: TileType[][],
    campX: number,
    campY: number,
    maxRadius: number,
  ): { x: number; y: number } {
    const height = grid.length;
    const width = grid[0]?.length ?? 0;
    let best: { x: number; y: number; score: number } | null = null;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (grid[y]![x] !== TileType.SAND) continue;
        const waterNear =
          grid[y + 1]?.[x] === TileType.WATER ||
          grid[y]?.[x + 1] === TileType.WATER ||
          grid[y]?.[x - 1] === TileType.WATER;
        if (!waterNear) continue;
        const dx = x - campX;
        const dy = y - campY;
        if (dx < 10 || dy < 8) continue;
        const score = Math.abs(dx - 0.42 * maxRadius) + Math.abs(dy - 0.38 * maxRadius);
        if (!best || score < best.score) best = { x, y, score };
      }
    }
    return best ?? { x: campX + Math.round(0.5 * maxRadius), y: campY + Math.round(0.48 * maxRadius) };
  }

  /** Additional creek branches — tributaries from woodlands toward open ground. */
  private carveExtraStreams(grid: TileType[][], campX: number, campY: number, maxRadius: number): void {
    const se = this.woodlands[1];
    if (se) {
      const startX = Math.round(se.x - se.radius * 0.35);
      const startY = Math.round(se.y + se.radius * 0.12);
      const midX = Math.round(campX + 0.22 * maxRadius);
      const midY = Math.round(campY + 0.3 * maxRadius);
      const endX = Math.round(campX + 0.34 * maxRadius);
      const endY = Math.round(campY + 0.42 * maxRadius);
      this.walkStream(grid, startX, startY, midX, midY, campX, campY, 901, true);
      this.paintStreamPool(grid, midX, midY, campX, campY, 2);
      this.walkStream(grid, midX, midY, endX, endY, campX, campY, 907, true);
    }

    const forkX = Math.round(this.woodlandCenter.x + 12);
    const forkY = Math.round(this.woodlandCenter.y + this.woodlandRadius * 0.42);
    const forkEndX = Math.round(this.woodlandCenter.x + this.woodlandRadius * 0.62);
    const forkEndY = Math.round(this.woodlandCenter.y + this.woodlandRadius * 0.72);
    this.walkStream(grid, forkX, forkY, forkEndX, forkEndY, campX, campY, 913, true);

    const westX = Math.round(campX - 0.28 * maxRadius);
    const westY = Math.round(campY + 0.08 * maxRadius);
    const westEndX = Math.round(campX - 0.12 * maxRadius);
    const westEndY = Math.round(campY + 0.2 * maxRadius);
    this.walkStream(grid, westX, westY, westEndX, westEndY, campX, campY, 919, true);
    this.paintStreamPool(grid, westEndX, westEndY, campX, campY, 2);
  }

  private walkStream(
    grid: TileType[][],
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    campX: number,
    campY: number,
    salt: number,
    widenSometimes: boolean,
  ): void {
    let x = x0;
    let y = y0;
    const height = grid.length;
    const width = grid[0]?.length ?? 0;
    for (let step = 0; step < 900; step++) {
      if (x === x1 && y === y1) break;
      this.tryPaintStream(grid, x, y, campX, campY);
      if (widenSometimes && hashTile(x, y, salt + 4) < 0.22) {
        this.tryPaintStream(grid, x + 1, y, campX, campY);
        this.tryPaintStream(grid, x, y + 1, campX, campY);
      }
      const jitter = hashTile(x, y, salt);
      if (jitter < 0.18) {
        const side = hashTile(x, y, salt + 9) < 0.5 ? 1 : -1;
        if (Math.abs(x1 - x) >= Math.abs(y1 - y)) y += side;
        else x += side;
      } else if (jitter < 0.42 && x !== x1) x += x1 > x ? 1 : -1;
      else if (jitter < 0.66 && y !== y1) y += y1 > y ? 1 : -1;
      else if (Math.abs(x1 - x) >= Math.abs(y1 - y) && x !== x1) x += x1 > x ? 1 : -1;
      else if (y !== y1) y += y1 > y ? 1 : -1;
      else if (x !== x1) x += x1 > x ? 1 : -1;
      if (x < 0) x = 0;
      else if (x >= width) x = width - 1;
      if (y < 0) y = 0;
      else if (y >= height) y = height - 1;
    }
    this.tryPaintStream(grid, x1, y1, campX, campY);
  }

  private paintStreamPool(
    grid: TileType[][],
    cx: number,
    cy: number,
    campX: number,
    campY: number,
    radius: number,
  ): void {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius + 1) continue;
        this.tryPaintStream(grid, cx + dx, cy + dy, campX, campY);
      }
    }
  }

  private tryPaintStream(grid: TileType[][], x: number, y: number, campX: number, campY: number): void {
    const row = grid[y];
    if (!row) return;
    const tile = row[x];
    if (tile === undefined) return;
    if (tile === TileType.WATER || tile === TileType.ROCK) return;
    const cdx = x - campX;
    const cdy = y - campY;
    if (cdx * cdx + cdy * cdy < 12 * 12) return;
    if (tile === TileType.GRASS || tile === TileType.FOREST || tile === TileType.WOODS || tile === TileType.PATH || tile === TileType.SAND) {
      row[x] = TileType.STREAM;
    }
  }

  /**
   * Scatters `count` patches around the island interior at deterministic
   * pseudo-random angles/radii/sizes (seeded by `seed` + patch index, via
   * hashTile — never Math.random, so the island layout never changes
   * between reloads). Radius/size are expressed as fractions of the
   * island's maxRadius.
   */
  private computePatchLayout(
    count: number,
    minRadiusFrac: number,
    maxRadiusFrac: number,
    minSizeFrac: number,
    maxSizeFrac: number,
    seed: number,
    maxRadius: number,
  ): Patch[] {
    const patches: Patch[] = [];
    for (let i = 0; i < count; i++) {
      const baseAngle = (i / count) * Math.PI * 2;
      const angleJitter = (hashTile(seed, i, 0) - 0.5) * ((Math.PI * 2) / count) * 0.8;
      const angle = baseAngle + angleJitter;

      const radiusFrac = minRadiusFrac + hashTile(seed, i, 1) * (maxRadiusFrac - minRadiusFrac);
      const sizeFrac = minSizeFrac + hashTile(seed, i, 2) * (maxSizeFrac - minSizeFrac);
      const r = maxRadius * radiusFrac;

      patches.push({
        dx: Math.cos(angle) * r,
        dy: Math.sin(angle) * r,
        radius: maxRadius * sizeFrac,
      });
    }
    return patches;
  }

  /** Stamps a roughly circular patch of `tile` onto the grid, grass-only (won't overwrite water/sand/other patches). */
  private carveInteriorPatch(
    grid: TileType[][],
    tile: TileType,
    centerX: number,
    centerY: number,
    radius: number,
  ): void {
    const minY = Math.max(0, Math.floor(centerY - radius));
    const maxY = Math.min(grid.length - 1, Math.ceil(centerY + radius));
    for (let y = minY; y <= maxY; y++) {
      const row = grid[y];
      if (!row) continue;
      const minX = Math.max(0, Math.floor(centerX - radius));
      const maxX = Math.min(row.length - 1, Math.ceil(centerX + radius));
      for (let x = minX; x <= maxX; x++) {
        const dx = x - centerX;
        const dy = y - centerY;
        if (Math.sqrt(dx * dx + dy * dy) <= radius && (row[x] === TileType.GRASS || row[x] === TileType.FOREST)) {
          row[x] = tile;
        }
      }
    }
  }

  /**
   * Tall mountain outcrops on ROCK tiles (see renderTerrainProp). FOREST tiles
   * are walkable grass floors; actual trees are placed by ResourceManager.
   */
  private renderStaticProps(): void {
    this.swayingSprites = [];
    for (let y = 0; y < this.heightTiles; y++) {
      for (let x = 0; x < this.widthTiles; x++) {
        if (this.grid[y]![x] !== TileType.ROCK) continue;
        this.renderTerrainProp(x, y, x * TILE_SIZE, y * TILE_SIZE);
      }
    }
    this.renderCave();
  }

  /** Build/unload ground chunks around the camera so the 3× island doesn't spawn 60k sprites. */
  public syncView(view: WorldView): void {
    const cs = GROUND_CHUNK_TILES;
    const minCx = Math.max(0, Math.floor(view.left / TILE_SIZE / cs) - VIEW_CHUNK_PAD);
    const maxCx = Math.min(
      Math.ceil(this.widthTiles / cs) - 1,
      Math.floor(view.right / TILE_SIZE / cs) + VIEW_CHUNK_PAD,
    );
    const minCy = Math.max(0, Math.floor(view.top / TILE_SIZE / cs) - VIEW_CHUNK_PAD);
    const maxCy = Math.min(
      Math.ceil(this.heightTiles / cs) - 1,
      Math.floor(view.bottom / TILE_SIZE / cs) + VIEW_CHUNK_PAD,
    );

    const needed = new Set<string>();
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = `${cx},${cy}`;
        needed.add(key);
        if (!this.chunks.has(key)) this.buildChunk(cx, cy);
      }
    }

    for (const key of this.activeChunkKeys) {
      if (needed.has(key)) continue;
      const chunk = this.chunks.get(key);
      if (!chunk) continue;
      this.groundLayer.removeChild(chunk.container);
      chunk.container.destroy({ children: true });
      this.chunks.delete(key);
    }
    this.activeChunkKeys.clear();
    for (const key of needed) this.activeChunkKeys.add(key);

    // Chunks are added after the cave mouth — keep the cave on top of the floor.
    if (this.caveMouth) this.groundLayer.addChild(this.caveMouth);
  }

  private buildChunk(cx: number, cy: number): void {
    const key = `${cx},${cy}`;
    const container = new Container();
    const x0 = cx * GROUND_CHUNK_TILES;
    const y0 = cy * GROUND_CHUNK_TILES;
    const x1 = Math.min(this.widthTiles, x0 + GROUND_CHUNK_TILES);
    const y1 = Math.min(this.heightTiles, y0 + GROUND_CHUNK_TILES);

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const tile = this.grid[y]![x]!;
        if (tile === TileType.WATER) continue;
        this.paintTile(container, tile, x, y);
      }
    }

    this.groundLayer.addChild(container);
    this.chunks.set(key, { container });
  }

  private paintTile(container: Container, tile: TileType, tileX: number, tileY: number): void {
    const worldX = tileX * TILE_SIZE;
    const worldY = tileY * TILE_SIZE;

    if (!this.textures) {
      const g = new Graphics();
      g.rect(0, 0, TILE_SIZE, TILE_SIZE).fill(TILE_COLOR[tile]);
      g.x = worldX;
      g.y = worldY;
      g.roundPixels = true;
      container.addChild(g);
      return;
    }

    if (tile === TileType.WATER) return;

    let fillSet: Texture[];
    if (tile === TileType.SAND) {
      fillSet = this.textures.sandFill;
    } else if (tile === TileType.PATH) {
      fillSet = this.grassland?.pathFill ?? this.textures.sandFill;
    } else if (tile === TileType.STREAM) {
      const grassSet = this.grassland?.grassFill ?? this.textures.grassFill;
      const under = new Sprite(pickVariant(grassSet, tileX, tileY, SALT_VARIANT));
      under.x = worldX;
      under.y = worldY;
      under.roundPixels = true;
      container.addChild(under);
      if (this.streamTextures) {
        const n = this.getTileAt(tileX, tileY - 1) === TileType.STREAM;
        const e = this.getTileAt(tileX + 1, tileY) === TileType.STREAM;
        const s = this.getTileAt(tileX, tileY + 1) === TileType.STREAM;
        const w = this.getTileAt(tileX - 1, tileY) === TileType.STREAM;
        const sprite = new Sprite(
          this.streamTextures.pick(n, e, s, w, Math.floor(hashTile(tileX, tileY, 330) * 4)),
        );
        sprite.x = worldX;
        sprite.y = worldY;
        sprite.roundPixels = true;
        container.addChild(sprite);
      } else {
        const sprite = new Sprite(this.textures.waterFill);
        sprite.x = worldX;
        sprite.y = worldY;
        sprite.roundPixels = true;
        container.addChild(sprite);
      }
      return;
    } else {
      fillSet = this.grassland?.grassFill ?? this.textures.grassFill;
    }

    const sprite = new Sprite(pickVariant(fillSet, tileX, tileY, SALT_VARIANT));
    sprite.x = worldX;
    sprite.y = worldY;
    sprite.roundPixels = true;
    if (tile === TileType.WOODS) sprite.tint = 0xdde8d4;
    container.addChild(sprite);
  }

  /**
   * Creates the tall mountain-outcrop prop for a ROCK tile, using the
   * hand-shaded procedural textures from ProceduralNature.ts (the dropped
   * tileset has no real cliff/mountain art — see that file's doc comment).
   * Scaled up and anchored at the BOTTOM of the tile so it visually grows
   * upward past the tile's own edge — and, crucially, pushed into the
   * shared Y-sortable `decorations` array (not the static groundLayer) so
   * the player correctly walks in front of / behind it depending on which
   * is visually lower on screen.
   */
  private renderTerrainProp(tileX: number, tileY: number, worldX: number, worldY: number): void {
    const texture = pickVariant(this.mountainTextures, tileX, tileY, SALT_OVERLAY_VARIANT);

    const sprite = new Sprite(texture);
    sprite.anchor.set(0.5, 1);

    const scale = 1.05 + hashTile(tileX, tileY, SALT_OVERLAY_SCALE) * 0.3;
    sprite.scale.set(scale);

    const bottomY = worldY + TILE_SIZE;
    sprite.x = worldX + TILE_SIZE / 2;
    sprite.y = bottomY;
    sprite.zIndex = bottomY;
    sprite.roundPixels = true; // static — never rotates/sways

    this.decorations.push(sprite);
  }

  /**
   * Draws a small dark "cave mouth" on the designated rock patch (see
   * generateGrid/caveTile). There's no real cave/dungeon-entrance sprite in
   * the current asset set, so this is deliberately a simple flat dark
   * shape, not a fake-detailed texture — a placeholder to mark where a
   * cave/dungeon transition will eventually go.
   *
   * TODO(dungeons): once a real cave-entrance asset (or the next area of
   * the roadmap) exists, replace this Graphics shape with a proper sprite,
   * and likely make this tile trigger a scene transition on interact.
   */
  private renderCave(): void {
    if (!this.caveTile) return;
    const { x, y } = this.caveTile;

    const mouth = new Graphics();
    mouth.roundRect(-6, -6, 12, 10, 3).fill({ color: 0x090909, alpha: 0.9 });
    mouth.roundRect(-3.5, -6, 7, 7, 2).fill({ color: 0x000000, alpha: 0.55 });
    mouth.x = x * TILE_SIZE + TILE_SIZE / 2;
    mouth.y = y * TILE_SIZE + TILE_SIZE / 2 + 3;
    mouth.roundPixels = true;
    this.caveMouth = mouth;
    this.groundLayer.addChild(mouth);
  }

  /**
   * Scatters sparse decoration props onto FOREST / GRASS / SAND. Purely visual
   * — never registered as interactables, never affects CollisionGrid.
   */
  private scatterDecorations(): void {
    if (!this.textures) return;

    const centerX = this.widthTiles / 2;
    const centerY = this.heightTiles / 2;

    for (let y = 0; y < this.heightTiles; y++) {
      for (let x = 0; x < this.widthTiles; x++) {
        const tile = this.grid[y]![x]!;
        if (tile !== TileType.SAND && tile !== TileType.GRASS && tile !== TileType.FOREST && tile !== TileType.WOODS) continue;

        // Keep the camp clearing readable.
        if (Math.abs(x - centerX) < 3 && Math.abs(y - centerY) < 3) continue;

        const nearStream = this.adjacentToStream(x, y);
        const chance =
          tile === TileType.FOREST
            ? DECORATION_CHANCE_FOREST
            : tile === TileType.SAND
              ? DECORATION_CHANCE_SAND
              : tile === TileType.WOODS
                ? DECORATION_CHANCE_FOREST * 0.5
                : nearStream
                  ? DECORATION_CHANCE_GRASS * 2.4
                  : DECORATION_CHANCE_GRASS;
        if (hashTile(x, y, SALT_DECO_CHANCE) >= chance) continue;

        const picked = nearStream ? this.pickStreamBankDecoration(tile, x, y) : this.pickDecoration(tile, x, y);
        if (!picked) continue;

        const sprite = new Sprite(picked.texture);
        sprite.anchor.set(0.5, 1);
        const scale = picked.scale;
        sprite.scale.set(scale);
        if (picked.flip) sprite.scale.x = -scale;

        const worldBottomY = y * TILE_SIZE + TILE_SIZE;
        sprite.x = x * TILE_SIZE + TILE_SIZE / 2;
        sprite.y = worldBottomY;
        sprite.zIndex = worldBottomY;

        this.decorations.push(sprite);

        if (picked.sway) {
          this.swayingSprites.push({ sprite, phase: hashTile(x, y, SALT_SWAY_PHASE) * Math.PI * 2 });
        } else {
          sprite.roundPixels = true;
        }
      }
    }
  }

  private pickDecoration(
    tile: TileType,
    x: number,
    y: number,
  ): { texture: Texture; scale: number; flip: boolean; sway: boolean; kind: string } | null {
    const textures = this.textures;
    if (!textures) return null;

    const roll = hashTile(x, y, SALT_DECO_KIND);
    const flip = hashTile(x, y, SALT_DECO_FLIP) < 0.5;
    const size = 0.72 + hashTile(x, y, SALT_DECO_SIZE) * 0.22;
    const nature = this.nature;

    if (nature) {
      if (tile === TileType.SAND) {
        if (roll < 0.55 && this.pack) {
          return { texture: this.pack.log, scale: 0.28 + size * 0.08, flip, sway: false, kind: "log" };
        }
        return { texture: pickVariant(nature.grasses, x, y, SALT_DECO_KIND + 8), scale: size * 0.55, flip: false, sway: true, kind: "grass" };
      }

      if (tile === TileType.FOREST || tile === TileType.WOODS) {
        if (roll < 0.28 && nature.stumps.length > 0) {
          return { texture: pickVariant(nature.stumps, x, y, SALT_DECO_KIND + 4), scale: size * 0.85, flip, sway: false, kind: "stump" };
        }
        if (roll < 0.62) {
          return { texture: pickVariant(nature.bushes, x, y, SALT_DECO_KIND + 5), scale: size * 0.62, flip: false, sway: true, kind: "bush" };
        }
        if (roll < 0.82) {
          return { texture: pickVariant(nature.grasses, x, y, SALT_DECO_KIND + 6), scale: size * 0.65, flip: false, sway: true, kind: "grass" };
        }
        return { texture: pickVariant(nature.flowers, x, y, SALT_DECO_KIND + 7), scale: size * 0.7, flip: false, sway: false, kind: "flower" };
      }

      if (roll < 0.3) {
        return { texture: pickVariant(nature.bushes, x, y, SALT_DECO_KIND + 5), scale: size * 0.62, flip: false, sway: true, kind: "bush" };
      }
      if (roll < 0.48 && nature.stumps.length > 0) {
        return { texture: pickVariant(nature.stumps, x, y, SALT_DECO_KIND + 4), scale: size * 0.8, flip, sway: false, kind: "stump" };
      }
      if (roll < 0.72) {
        return { texture: pickVariant(nature.flowers, x, y, SALT_DECO_KIND + 6), scale: size * 0.75, flip: false, sway: false, kind: "flower" };
      }
      return { texture: pickVariant(nature.grasses, x, y, SALT_DECO_KIND + 7), scale: size * 0.7, flip: false, sway: true, kind: "grass" };
    }

    if (tile === TileType.SAND) {
      if (roll < 0.45) {
        return { texture: pickVariant(textures.bushProps, x, y, SALT_DECO_KIND + 8), scale: size * 0.7, flip: false, sway: true, kind: "bush" };
      }
      return { texture: pickVariant(textures.bushProps, x, y, SALT_DECO_KIND + 5), scale: size * 0.65, flip: false, sway: true, kind: "bush" };
    }

    if (tile === TileType.FOREST) {
      return { texture: pickVariant(textures.bushProps, x, y, SALT_DECO_KIND + 5), scale: size * 0.75, flip: false, sway: true, kind: "bush" };
    }

    return { texture: pickVariant(textures.bushProps, x, y, SALT_DECO_KIND + 5), scale: size * 0.85, flip: false, sway: true, kind: "bush" };
  }

  private adjacentToStream(x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (this.getTileAt(x + dx, y + dy) === TileType.STREAM) return true;
      }
    }
    return false;
  }

  private pickStreamBankDecoration(
    tile: TileType,
    x: number,
    y: number,
  ): { texture: Texture; scale: number; flip: boolean; sway: boolean; kind: string } | null {
    const nature = this.nature;
    const textures = this.textures;
    if (!textures) return null;
    const roll = hashTile(x, y, SALT_DECO_KIND + 21);
    const flip = hashTile(x, y, SALT_DECO_FLIP) < 0.5;
    const size = 0.65 + hashTile(x, y, SALT_DECO_SIZE) * 0.2;
    if (nature) {
      if (roll < 0.34) {
        return { texture: pickVariant(nature.grasses, x, y, SALT_DECO_KIND + 22), scale: size * 0.7, flip: false, sway: true, kind: "grass" };
      }
      if (roll < 0.55 && nature.rocks.length > 0) {
        return { texture: pickVariant(nature.rocks, x, y, SALT_DECO_KIND + 23), scale: size * 0.45, flip, sway: false, kind: "rock" };
      }
      if (roll < 0.72) {
        return { texture: pickVariant(nature.bushes, x, y, SALT_DECO_KIND + 24), scale: size * 0.5, flip: false, sway: true, kind: "bush" };
      }
      if (this.pack && roll < 0.84) {
        return { texture: this.pack.log, scale: 0.22 + size * 0.08, flip, sway: false, kind: "log" };
      }
      return { texture: pickVariant(nature.flowers, x, y, SALT_DECO_KIND + 25), scale: size * 0.65, flip: false, sway: false, kind: "flower" };
    }
    return this.pickDecoration(tile, x, y);
  }

  /**
   * Per-frame upkeep: advances the looping water animation and the subtle
   * foliage sway. Call once per frame from Game's tick. Both effects only
   * ever reassign an existing texture/rotation on already-created sprites
   * — no new PIXI objects are ever created here.
   */
  public update(deltaMS: number): void {
    this.updateWaterAnimation(deltaMS);
    this.updateFoliageSway(deltaMS);
  }

  private updateWaterAnimation(deltaMS: number): void {
    const frames = this.textures?.waterAnimFrames;
    if (!frames || !this.oceanFill) return;

    this.waterAnimTimer += deltaMS;
    if (this.waterAnimTimer < WATER_FRAME_INTERVAL_MS) return;
    this.waterAnimTimer = 0;

    this.waterFrameIndex = (this.waterFrameIndex + 1) % frames.length;
    this.oceanFill.texture = frames[this.waterFrameIndex]!;
  }

  private updateFoliageSway(deltaMS: number): void {
    if (this.swayingSprites.length === 0) return;
    this.swayTimer += deltaMS;

    for (const { sprite, phase } of this.swayingSprites) {
      if (!sprite.renderable) continue;
      sprite.rotation = Math.sin(this.swayTimer * SWAY_SPEED + phase) * SWAY_AMPLITUDE;
    }
  }

  /** Returns the tile type at the given tile coordinate, or WATER if out of bounds. */
  public getTileAt(tileX: number, tileY: number): TileType {
    if (tileY < 0 || tileY >= this.heightTiles || tileX < 0 || tileX >= this.widthTiles) {
      return TileType.WATER;
    }
    return this.grid[tileY]![tileX]!;
  }

  /** Converts world pixel coordinates to tile coordinates. */
  public worldToTile(worldX: number, worldY: number): { tileX: number; tileY: number } {
    return {
      tileX: Math.floor(worldX / TILE_SIZE),
      tileY: Math.floor(worldY / TILE_SIZE),
    };
  }

  /** Converts tile coordinates to world pixel coordinates (top-left of the tile). */
  public tileToWorld(tileX: number, tileY: number): { worldX: number; worldY: number } {
    return { worldX: tileX * TILE_SIZE, worldY: tileY * TILE_SIZE };
  }

  /** 0 at the woodland edge, 1 in the core. Uses the nearest woodland blob. */
  public woodsDepth(tileX: number, tileY: number): number {
    if (this.getTileAt(tileX, tileY) !== TileType.WOODS) return 0;
    let best = 0;
    for (const spec of this.woodlands) {
      const dx = tileX - spec.x;
      const dy = tileY - spec.y;
      const dist = Math.sqrt(dx * dx + dy * dy) / Math.max(spec.radius, 1);
      best = Math.max(best, clamp(1 - dist / Math.max(spec.core, 0.2), 0, 1));
    }
    return best;
  }

  public woodsStyle(tileX: number, tileY: number): "dense" | "open" {
    let best: WoodlandSpec | null = null;
    let bestDist = Infinity;
    for (const spec of this.woodlands) {
      const dx = tileX - spec.x;
      const dy = tileY - spec.y;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = spec;
      }
    }
    return best?.style ?? "dense";
  }

  /** World-pixel distance to the nearest creek tile. Large if none. */
  public nearestStreamDist(worldX: number, worldY: number): number {
    if (this.streamTiles.length === 0) return 9999;
    let best = Infinity;
    for (const t of this.streamTiles) {
      const cx = t.x * TILE_SIZE + TILE_SIZE / 2;
      const cy = t.y * TILE_SIZE + TILE_SIZE / 2;
      const dx = worldX - cx;
      const dy = worldY - cy;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  /** South-shore sand spawn for Phase 1. */
  public findBeachSpawn(): { tileX: number; tileY: number } {
    const cx = Math.floor(this.widthTiles / 2);
    let best: { tileX: number; tileY: number } | null = null;
    let bestScore = Infinity;
    for (let y = this.heightTiles - 1; y >= Math.floor(this.heightTiles * 0.55); y--) {
      for (let x = 0; x < this.widthTiles; x++) {
        if (this.getTileAt(x, y) !== TileType.SAND) continue;
        if (this.getTileAt(x, y + 1) !== TileType.WATER && this.getTileAt(x, y + 2) !== TileType.WATER) continue;
        const score = Math.abs(x - cx) + (this.heightTiles - y) * 0.15;
        if (score < bestScore) {
          bestScore = score;
          best = { tileX: x, tileY: y };
        }
      }
    }
    return best ?? { tileX: cx, tileY: Math.floor(this.heightTiles * 0.85) };
  }

  public findWoodsCore(): { tileX: number; tileY: number } {
    const tx = Math.round(this.woodlandCenter.x);
    const ty = Math.round(this.woodlandCenter.y);
    for (let r = 0; r < 20; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = tx + dx;
          const y = ty + dy;
          if (this.getTileAt(x, y) === TileType.WOODS) return { tileX: x, tileY: y };
        }
      }
    }
    return { tileX: tx, tileY: ty };
  }

  public get pixelWidth(): number {
    return this.widthTiles * TILE_SIZE;
  }

  public get pixelHeight(): number {
    return this.heightTiles * TILE_SIZE;
  }
}
