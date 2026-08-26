import { Assets, Texture } from "pixi.js";

/**
 * Central manifest of every texture the game needs. Add new entries here as
 * assets are dropped into public/assets/** — nothing else needs to change,
 * callers just ask AssetLoader.get("someKey") once loadAll() has resolved.
 */
const MANIFEST = {
  playerWalkDown: "assets/characters/survivor/walk-down.png",
  playerWalkLeft: "assets/characters/survivor/walk-left.png",
  playerWalkRight: "assets/characters/survivor/walk-right.png",
  playerWalkUp: "assets/characters/survivor/walk-up.png",
  playerWake: "assets/characters/survivor/wake.png",

  tileset: "assets/tiles/Water and Island tiles.png",
  waterAnim: "assets/tiles/generated/water_anim.png",

  uiInventorySlot: "assets/ui/Theme/Theme Wood/inventory_cell.png",

  campfireSheet: "assets/island/camp/CampFire.png",
  islandPack: "assets/island/Tilemap+Sprites.png",

  natureTrees: "assets/island/nature/Nature_MP_Trees.png",
  natureRocks: "assets/island/nature/Nature_MP_Rocks.png",
  naturePlants: "assets/island/nature/Nature_MP_Smaller_Plants.png",
  natureStumps: "assets/island/nature/Nature_MP_Stumps.png",
  grassland: "assets/island/terrain/top-down-grassland.png",
  punyworld: "assets/island/terrain/punyworld-overworld-tileset.png",

  storyRadio: "assets/story/walkie_talkie_32x32.png",
  storyBoombox: "assets/story/boom_box_32x32.png",
  storyLaptop: "assets/story/laptop.png",
  storyPhoto: "assets/story/photo.png",
  storyPhotoBack: "assets/story/photo-back.png",
} as const;

export type AssetKey = keyof typeof MANIFEST;

class AssetLoaderImpl {
  private textures = new Map<AssetKey, Texture>();
  private loaded = false;

  public async loadAll(): Promise<void> {
    if (this.loaded) return;

    const entries = Object.entries(MANIFEST) as [AssetKey, string][];

    await Promise.all(
      entries.map(async ([key, path]) => {
        try {
          const texture = await Assets.load<Texture>(path);
          texture.source.scaleMode = "nearest";
          texture.source.autoGenerateMipmaps = false;
          this.textures.set(key, texture);
        } catch (err) {
          console.warn(`[AssetLoader] Failed to load "${key}" from ${path}`, err);
        }
      }),
    );

    this.loaded = true;
  }

  public get(key: AssetKey): Texture | undefined {
    return this.textures.get(key);
  }
}

export const AssetLoader = new AssetLoaderImpl();
