import { AnimatedSprite, Assets, Texture } from "pixi.js";
import { TILE_SIZE } from "../config/constants";
import { hashTile } from "../utils/helpers";
import { IslandMap } from "./IslandMap";
import { TileType } from "./TileType";

const BUTTERFLY_COUNT = 9;
const FRAME_MS = 90;

/**
 * A few tiny decorative butterflies. No interaction, no collision —
 * they just drift over meadows so the island feels alive.
 */
export class Butterflies {
  public readonly sprites: AnimatedSprite[] = [];
  private readonly homes: Array<{ x: number; y: number; phase: number; speed: number }> = [];
  private timeMs = 0;

  public static async loadFrames(): Promise<Texture[]> {
    const frames: Texture[] = [];
    for (let i = 1; i <= 11; i++) {
      try {
        const texture = await Assets.load<Texture>(`assets/island/nature/butterflies/butterfly${i}.png`);
        texture.source.scaleMode = "nearest";
        texture.source.autoGenerateMipmaps = false;
        frames.push(texture);
      } catch (err) {
        console.warn(`[Butterflies] missing frame ${i}`, err);
      }
    }
    return frames;
  }

  constructor(islandMap: IslandMap, frames: Texture[], maxCount = BUTTERFLY_COUNT) {
    if (frames.length === 0) return;

    const spots: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < islandMap.heightTiles; y++) {
      for (let x = 0; x < islandMap.widthTiles; x++) {
        const tile = islandMap.getTileAt(x, y);
        if (tile !== TileType.GRASS && tile !== TileType.FOREST) continue;
        if (hashTile(x, y, 811) < 0.012) spots.push({ x, y });
      }
    }

    for (let i = 0; i < Math.min(maxCount, spots.length); i++) {
      const spot = spots[Math.floor((i * 17 + 3) % spots.length)]!;
      const world = islandMap.tileToWorld(spot.x, spot.y);
      const homeX = world.worldX + TILE_SIZE / 2;
      const homeY = world.worldY + TILE_SIZE / 2;
      const sprite = new AnimatedSprite(frames);
      sprite.anchor.set(0.5, 0.5);
      sprite.roundPixels = true;
      sprite.animationSpeed = (1000 / 60) / FRAME_MS;
      sprite.loop = true;
      sprite.play();
      sprite.x = homeX;
      sprite.y = homeY;
      sprite.zIndex = homeY - 10;
      this.sprites.push(sprite);
      this.homes.push({
        x: homeX,
        y: homeY,
        phase: hashTile(spot.x, spot.y, 812) * Math.PI * 2,
        speed: 0.0007 + hashTile(spot.x, spot.y, 813) * 0.0005,
      });
    }
  }

  public update(deltaMS: number): void {
    if (this.sprites.length === 0) return;
    this.timeMs += deltaMS;
    for (let i = 0; i < this.sprites.length; i++) {
      const home = this.homes[i]!;
      const sprite = this.sprites[i]!;
      const t = this.timeMs * home.speed + home.phase;
      sprite.x = home.x + Math.sin(t) * 10 + Math.sin(t * 1.7) * 4;
      sprite.y = home.y + Math.cos(t * 0.85) * 6;
      sprite.zIndex = sprite.y - 10;
    }
  }
}
