import { Renderer, Texture } from "pixi.js";
import { AssetLoader } from "../core/AssetLoader";
import {
  CAMP_RESOURCE_EXCLUSION_RADIUS,
  RESOURCE_BUSH_RESPAWN_MS,
  RESOURCE_BUSH_YIELD,
  RESOURCE_ROCK_RESPAWN_MS,
  RESOURCE_ROCK_YIELD,
  RESOURCE_TREE_HITS,
  RESOURCE_TREE_RESPAWN_MS,
  RESOURCE_TREE_YIELD,
  TILE_SIZE,
} from "../config/constants";
import { hashTile, pickVariant } from "../utils/helpers";
import { ResourceInventory } from "../state/ResourceInventory";
import { ResourceNode } from "../entities/ResourceNode";
import { buildTreeStumpTexture } from "./ProceduralNature";
import { CollisionGrid } from "./CollisionGrid";
import { IslandMap } from "./IslandMap";
import { NaturePackTextures } from "./NaturePack";
import { SplitTree } from "./IslandPack";
import { buildTileTextureSet } from "./TileTextures";
import { TileType } from "./TileType";

const ROCK_SCATTER_SPACING = 4;
const MAX_ROCKS_DESKTOP = 620;
const MAX_ROCKS_MOBILE = 280;

const BUSH_MIN_SPACING_TILES = 3;
const MAX_BUSHES = 160;

const SCATTER_TREE_SPACING = 3;
const MAX_SCATTER_TREES = 900;

const MAX_WOODS_TREES_DESKTOP = 2400;
const MAX_WOODS_TREES_MOBILE = 1400;

const SALT_TREE_SCALE = 507;
const SALT_ROCK_TEX = 504;
const SALT_BUSH_TEX = 506;
const SALT_WIND = 508;
const SALT_TREE_KIND = 510;

function treeScale(tree: SplitTree, seed: number): number {
  const target = 36 + seed * 12;
  return target / tree.height;
}

function rockScale(texture: Texture, seed: number): number {
  const target = 12 + seed * 10;
  return target / Math.max(texture.height, 1);
}

/**
 * Places gatherable ResourceNode entities on top of the already-generated
 * IslandMap. Decorative bushes/stumps/flowers live in IslandMap.decorations.
 *
 * Every tree and every rock is gatherable. Dead-tree art is not used.
 * Scattered trees on FOREST tiles are unchanged. A separate dense woodland
 * biome (WOODS) gets overlapping canopies and cluster packing.
 */
export class ResourceManager {
  public readonly nodes: ResourceNode[] = [];
  private readonly maxWoodsTrees: number;
  private readonly maxScatterTrees: number;
  private readonly lightDensity: boolean;

  constructor(
    islandMap: IslandMap,
    inventory: ResourceInventory,
    campWorldPos: { x: number; y: number },
    renderer: Renderer,
    nature: NaturePackTextures | undefined,
    collision: CollisionGrid,
    density?: { mobile?: boolean },
  ) {
    this.lightDensity = density?.mobile === true;
    this.maxWoodsTrees = this.lightDensity ? MAX_WOODS_TREES_MOBILE : MAX_WOODS_TREES_DESKTOP;
    this.maxScatterTrees = this.lightDensity ? 520 : MAX_SCATTER_TREES;
    const textures = buildTileTextureSet(AssetLoader.get("tileset"), undefined);
    if (!textures) {
      console.warn("[ResourceManager] Tileset missing, no rock/bush resource nodes placed.");
    }

    const stumpTexture = nature?.stumps[0] ?? buildTreeStumpTexture(renderer);
    const w = islandMap.widthTiles;
    const h = islandMap.heightTiles;
    const occupied = new Uint8Array(w * h);

    const forest: Array<{ x: number; y: number; sort: number }> = [];
    const openGround: Array<{ x: number; y: number; tile: TileType; sort: number }> = [];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tile = islandMap.getTileAt(x, y);
        if (tile === TileType.PATH || tile === TileType.WATER || tile === TileType.ROCK || tile === TileType.STREAM) continue;

        const world = islandMap.tileToWorld(x, y);
        const centerX = world.worldX + TILE_SIZE / 2;
        const bottomY = world.worldY + TILE_SIZE;
        if (this.tooCloseToCamp(centerX, bottomY, campWorldPos)) continue;

        if (tile === TileType.FOREST) {
          forest.push({ x, y, sort: hashTile(x, y, 900) });
        }
        if (tile === TileType.GRASS || tile === TileType.SAND || tile === TileType.FOREST) {
          openGround.push({ x, y, tile, sort: hashTile(x, y, 901) });
        }
      }
    }

    forest.sort((a, b) => a.sort - b.sort);
    openGround.sort((a, b) => a.sort - b.sort);

    const free = (x: number, y: number, spacing: number): boolean => {
      const r2 = spacing * spacing;
      for (let dy = -spacing; dy <= spacing; dy++) {
        for (let dx = -spacing; dx <= spacing; dx++) {
          if (dx * dx + dy * dy >= r2) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (occupied[ny * w + nx]) return false;
        }
      }
      return true;
    };
    const mark = (x: number, y: number): void => {
      occupied[y * w + x] = 1;
    };

    if (nature && nature.leafyTrees.length > 0) {
      let scatterCount = 0;
      for (const t of forest) {
        if (scatterCount >= this.maxScatterTrees) break;
        if (occupied[t.y * w + t.x]) continue;
        if (!free(t.x, t.y, SCATTER_TREE_SPACING)) continue;
        const world = islandMap.tileToWorld(t.x, t.y);
        collision.setBlocked(t.x, t.y, true);
        mark(t.x, t.y);
        scatterCount += 1;
        this.nodes.push(
          this.makeGatherTree(
            nature,
            inventory,
            stumpTexture,
            world.worldX + TILE_SIZE / 2,
            world.worldY + TILE_SIZE,
            t.x,
            t.y,
            collision,
            true,
          ),
        );
      }

      this.placeDenseWoodland(islandMap, nature, inventory, stumpTexture, collision, occupied);
    }

    const rockTex = nature?.rocks.length
      ? nature.rocks
      : textures
        ? [...textures.rockProps, ...textures.pebbleProps]
        : [];
    const bushTex = nature?.bushes.length ? nature.bushes : textures?.bushProps ?? [];
    const maxRocks = this.lightDensity ? MAX_ROCKS_MOBILE : MAX_ROCKS_DESKTOP;
    const chosenRocks: Array<{ x: number; y: number }> = [];
    const chosenBushes: Array<{ x: number; y: number }> = [];

    if (rockTex.length > 0) {
      this.placeRockVeins(islandMap, inventory, occupied, rockTex, chosenRocks, maxRocks, w, h);
    }

    for (const t of openGround) {
      if (chosenRocks.length >= maxRocks && chosenBushes.length >= MAX_BUSHES) break;
      if (occupied[t.y * w + t.x]) continue;

      const world = islandMap.tileToWorld(t.x, t.y);
      const centerX = world.worldX + TILE_SIZE / 2;
      const bottomY = world.worldY + TILE_SIZE;

      if (
        rockTex.length > 0 &&
        chosenRocks.length < maxRocks &&
        this.spacingOk(chosenRocks, t.x, t.y, ROCK_SCATTER_SPACING)
      ) {
        chosenRocks.push({ x: t.x, y: t.y });
        occupied[t.y * w + t.x] = 1;
        const tex = pickVariant(rockTex, t.x, t.y, SALT_ROCK_TEX);
        this.nodes.push(
          new ResourceNode(
            inventory,
            centerX,
            bottomY,
            {
              texture: tex,
              resourceType: "stone",
              yieldAmount: RESOURCE_ROCK_YIELD,
              hitsToHarvest: 1,
              respawnMs: RESOURCE_ROCK_RESPAWN_MS,
              scale: rockScale(tex, hashTile(t.x, t.y, SALT_ROCK_TEX + 3)),
              showGatherHint: true,
            },
            hashTile(t.x, t.y, SALT_WIND),
          ),
        );
        continue;
      }

      if (
        t.tile !== TileType.SAND &&
        bushTex.length > 0 &&
        chosenBushes.length < MAX_BUSHES &&
        this.spacingOk(chosenBushes, t.x, t.y, BUSH_MIN_SPACING_TILES)
      ) {
        chosenBushes.push({ x: t.x, y: t.y });
        this.nodes.push(
          new ResourceNode(
            inventory,
            centerX,
            bottomY,
            {
              texture: pickVariant(bushTex, t.x, t.y, SALT_BUSH_TEX),
              resourceType: "berries",
              yieldAmount: RESOURCE_BUSH_YIELD,
              hitsToHarvest: 1,
              respawnMs: RESOURCE_BUSH_RESPAWN_MS,
              scale: 0.58 + hashTile(t.x, t.y, SALT_BUSH_TEX) * 0.22,
              hasBerries: true,
            },
            hashTile(t.x, t.y, SALT_WIND),
          ),
        );
      }
    }
  }

  /** Winding stone veins from mountain edges plus a few inland seams. */
  private placeRockVeins(
    islandMap: IslandMap,
    inventory: ResourceInventory,
    occupied: Uint8Array,
    rockTex: Texture[],
    chosenRocks: Array<{ x: number; y: number }>,
    maxRocks: number,
    w: number,
    h: number,
  ): void {
    const foothills: Array<{ x: number; y: number }> = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const tile = islandMap.getTileAt(x, y);
        if (tile === TileType.WATER || tile === TileType.ROCK || tile === TileType.PATH) continue;
        let nextToMountain = false;
        for (let dy = -1; dy <= 1 && !nextToMountain; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (islandMap.getTileAt(x + dx, y + dy) === TileType.ROCK) {
              nextToMountain = true;
              break;
            }
          }
        }
        if (nextToMountain) foothills.push({ x, y });
      }
    }

    for (const t of foothills) {
      if (chosenRocks.length >= maxRocks) return;
      if (occupied[t.y * w + t.x]) continue;
      if (hashTile(t.x, t.y, 700) > 0.42) continue;
      this.stampRock(islandMap, inventory, occupied, rockTex, chosenRocks, t.x, t.y, w);
    }

    const veinCount = this.lightDensity ? 9 : 16;
    for (let i = 0; i < veinCount && chosenRocks.length < maxRocks; i++) {
      const seed = foothills.length > 0
        ? foothills[Math.floor(hashTile(i, 19, 710) * foothills.length)]!
        : { x: Math.floor(w * (0.25 + hashTile(i, 20, 711) * 0.5)), y: Math.floor(h * (0.25 + hashTile(i, 21, 712) * 0.5)) };
      let x = seed.x;
      let y = seed.y;
      const length = 16 + Math.floor(hashTile(i, 22, 713) * 22);
      let dirX = hashTile(i, 23, 714) < 0.5 ? 1 : -1;
      let dirY = hashTile(i, 24, 715) < 0.5 ? 1 : -1;
      for (let step = 0; step < length && chosenRocks.length < maxRocks; step++) {
        const tile = islandMap.getTileAt(x, y);
        if (
          tile === TileType.GRASS ||
          tile === TileType.FOREST ||
          tile === TileType.WOODS ||
          tile === TileType.SAND
        ) {
          this.stampRock(islandMap, inventory, occupied, rockTex, chosenRocks, x, y, w);
          if (hashTile(x, y, 716) < 0.35) {
            this.stampRock(islandMap, inventory, occupied, rockTex, chosenRocks, x + dirY, y + dirX, w);
          }
        }
        const turn = hashTile(x, y, 717 + i);
        if (turn < 0.18) dirX = -dirX;
        else if (turn < 0.36) dirY = -dirY;
        if (hashTile(x, y, 718) < 0.55) x += dirX;
        else y += dirY;
        if (x < 2) x = 2;
        else if (x >= w - 2) x = w - 3;
        if (y < 2) y = 2;
        else if (y >= h - 2) y = h - 3;
      }
    }
  }

  private stampRock(
    islandMap: IslandMap,
    inventory: ResourceInventory,
    occupied: Uint8Array,
    rockTex: Texture[],
    chosenRocks: Array<{ x: number; y: number }>,
    x: number,
    y: number,
    w: number,
  ): void {
    const tile = islandMap.getTileAt(x, y);
    if (tile === TileType.WATER || tile === TileType.ROCK || tile === TileType.PATH) return;
    if (y < 0 || x < 0) return;
    if (occupied[y * w + x]) return;
    chosenRocks.push({ x, y });
    occupied[y * w + x] = 1;
    const world = islandMap.tileToWorld(x, y);
    const tex = pickVariant(rockTex, x, y, SALT_ROCK_TEX);
    const jx = (hashTile(x, y, 719) - 0.5) * 6;
    const jy = (hashTile(x, y, 720) - 0.5) * 4;
    this.nodes.push(
      new ResourceNode(
        inventory,
        world.worldX + TILE_SIZE / 2 + jx,
        world.worldY + TILE_SIZE + jy,
        {
          texture: tex,
          resourceType: "stone",
          yieldAmount: RESOURCE_ROCK_YIELD,
          hitsToHarvest: 1,
          respawnMs: RESOURCE_ROCK_RESPAWN_MS,
          scale: rockScale(tex, hashTile(x, y, SALT_ROCK_TEX + 3)) * (0.9 + hashTile(x, y, 721) * 0.45),
          showGatherHint: true,
        },
        hashTile(x, y, SALT_WIND),
      ),
    );
  }

  private placeDenseWoodland(
    islandMap: IslandMap,
    nature: NaturePackTextures,
    inventory: ResourceInventory,
    stumpTexture: Texture,
    collision: CollisionGrid,
    occupied: Uint8Array,
  ): void {
    const w = islandMap.widthTiles;
    const h = islandMap.heightTiles;
    const woods: Array<{ x: number; y: number; depth: number; sort: number }> = [];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (islandMap.getTileAt(x, y) !== TileType.WOODS) continue;
        if (this.nearPath(islandMap, x, y)) continue;
        woods.push({
          x,
          y,
          depth: islandMap.woodsDepth(x, y),
          sort: hashTile(x, y, 940),
        });
      }
    }
    woods.sort((a, b) => a.sort - b.sort);

    let placed = 0;
    const plant = (x: number, y: number, depth: number, salt: number, dense: boolean): void => {
      if (placed >= this.maxWoodsTrees) return;
      const world = islandMap.tileToWorld(x, y);
      const jitter = dense ? 2 : 18;
      const jitterY = dense ? 1.5 : 12;
      const jx = (hashTile(x, y, salt) - 0.5) * jitter;
      const jy = (hashTile(x, y, salt + 3) - 0.5) * jitterY;
      const open = islandMap.woodsStyle(x, y) === "open";
      const block = !open && hashTile(x, y, salt + 9) < (dense ? 0.55 : 0.22) && !this.nearPath(islandMap, x, y);
      if (block) collision.setBlocked(x, y, true);
      occupied[y * w + x] = 1;
      placed += 1;
      this.nodes.push(
        this.makeGatherTree(
          nature,
          inventory,
          stumpTexture,
          world.worldX + TILE_SIZE / 2 + jx,
          world.worldY + TILE_SIZE + jy,
          x,
          y,
          collision,
          block,
          1.05 + depth * (open ? 0.12 : dense ? 0.38 : 0.3),
        ),
      );
    };

    for (let i = 0; i < 32 && placed < this.maxWoodsTrees; i++) {
      if (woods.length === 0) break;
      const seed = woods[Math.floor(hashTile(i, 11, 955) * woods.length)]!;
      const openStyle = islandMap.woodsStyle(seed.x, seed.y) === "open";
      const members = openStyle
        ? 5 + Math.floor(hashTile(i, 12, 956) * 8)
        : 10 + Math.floor(hashTile(i, 12, 956) * 18);
      const radius = openStyle ? 2 + Math.floor(hashTile(i, 13, 957) * 4) : 1 + Math.floor(hashTile(i, 13, 957) * 2);
      for (let n = 0; n < members; n++) {
        const ox = Math.round((hashTile(i, n, 958) - 0.5) * radius * 2);
        const oy = Math.round((hashTile(i, n, 959) - 0.5) * radius * 2);
        const tx = seed.x + ox;
        const ty = seed.y + oy;
        if (islandMap.getTileAt(tx, ty) !== TileType.WOODS) continue;
        if (this.nearPath(islandMap, tx, ty)) continue;
        const dense = islandMap.woodsStyle(tx, ty) === "dense";
        plant(tx, ty, islandMap.woodsDepth(tx, ty), 970 + n, dense);
      }
    }

    for (const t of woods) {
      if (placed >= this.maxWoodsTrees) break;
      const open = islandMap.woodsStyle(t.x, t.y) === "open";
      const dense = !open;
      const chance = open ? 0.18 + t.depth * 0.28 : 0.82 + t.depth * 0.18;
      if (hashTile(t.x, t.y, 980) > chance) continue;
      plant(t.x, t.y, t.depth, 981, dense);
      if (this.lightDensity) continue;
      if (dense && t.depth > 0.45) {
        plant(t.x, t.y, t.depth, 982, true);
        if (t.depth > 0.62 && hashTile(t.x, t.y, 983) < 0.72) plant(t.x, t.y, t.depth, 984, true);
        if (t.depth > 0.78 && hashTile(t.x, t.y, 985) < 0.55) plant(t.x, t.y, t.depth, 986, true);
      } else if (!open && t.depth > 0.55 && hashTile(t.x, t.y, 982) < 0.42) {
        plant(t.x, t.y, t.depth, 983, false);
      }
    }
  }

  private nearPath(islandMap: IslandMap, x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tile = islandMap.getTileAt(x + dx, y + dy);
        if (tile === TileType.PATH || tile === TileType.STREAM) return true;
      }
    }
    return false;
  }

  private makeGatherTree(
    nature: NaturePackTextures,
    inventory: ResourceInventory,
    stumpTexture: Texture,
    centerX: number,
    bottomY: number,
    x: number,
    y: number,
    collision: CollisionGrid,
    blocked: boolean,
    scaleMul = 1,
  ): ResourceNode {
    const pineChance = nature.pineTrees.length > 0 ? 0.38 : 0;
    const usePine = hashTile(x, y, SALT_TREE_KIND + 4) < pineChance;
    const tree = usePine
      ? pickVariant(nature.pineTrees, x, y, SALT_TREE_KIND)
      : pickVariant(nature.leafyTrees, x, y, SALT_TREE_KIND);
    return new ResourceNode(
      inventory,
      centerX,
      bottomY,
      {
        tree,
        depletedTexture: stumpTexture,
        resourceType: "wood",
        yieldAmount: RESOURCE_TREE_YIELD,
        hitsToHarvest: RESOURCE_TREE_HITS,
        respawnMs: RESOURCE_TREE_RESPAWN_MS,
        scale: treeScale(tree, hashTile(x, y, SALT_TREE_SCALE)) * scaleMul,
        onFullyHarvested: blocked ? () => collision.setBlocked(x, y, false) : undefined,
        onRespawned: blocked ? () => collision.setBlocked(x, y, true) : undefined,
      },
      hashTile(x, y, SALT_WIND),
    );
  }

  private spacingOk(chosen: ReadonlyArray<{ x: number; y: number }>, x: number, y: number, minTiles: number): boolean {
    for (const c of chosen) {
      const dx = c.x - x;
      const dy = c.y - y;
      if (dx * dx + dy * dy < minTiles * minTiles) return false;
    }
    return true;
  }

  private tooCloseToCamp(worldX: number, worldY: number, camp: { x: number; y: number }): boolean {
    const dx = worldX - camp.x;
    const dy = worldY - camp.y;
    return dx * dx + dy * dy < CAMP_RESOURCE_EXCLUSION_RADIUS * CAMP_RESOURCE_EXCLUSION_RADIUS;
  }

  public update(deltaMS: number): void {
    for (const node of this.nodes) {
      if (!node.view.renderable && !node.needsOffscreenUpdate) continue;
      node.update(deltaMS);
    }
  }
}
