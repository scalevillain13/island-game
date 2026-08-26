import { Container, Sprite, Text, TextStyle, Texture } from "pixi.js";
import { AMBIENT_NIGHT_DELAY_MS, NIGHT_FADE_MS, TILE_SIZE } from "../config/constants";
import { Phase1Save, loadPhase1Save, persistPhase1Save } from "./phase1Flags";
import { InputManager } from "../core/InputManager";
import { AmbientAudio } from "../audio/AmbientAudio";
import { Player } from "../entities/Player";
import { Camp } from "../entities/Camp";
import { HUD } from "../ui/HUD";
import { Camera } from "../world/Camera";
import { CollisionGrid } from "../world/CollisionGrid";
import { IslandMap } from "../world/IslandMap";
import { IslandPackTextures } from "../world/IslandPack";
import { InteractionManager } from "../systems/InteractionManager";
import { TileType } from "../world/TileType";
import { StoryArt, storyTargetScale } from "./StoryArt";
import { StoryProp } from "./StoryProp";
import {
  StoryOverlay,
  heroLine,
  radioLine,
  thought,
  titleCard,
} from "./StoryOverlay";

export interface Phase1Context {
  overlay: StoryOverlay;
  player: Player;
  camp: Camp;
  camera: Camera;
  hud: HUD;
  audio: AmbientAudio;
  input: InputManager;
  islandMap: IslandMap;
  collision: CollisionGrid;
  interaction: InteractionManager;
  entityLayer: Container;
  /** Player, camp, story props, butterflies — Y-sorted every frame. */
  dynamicEntityLayer: Container;
  islandPack: IslandPackTextures | undefined;
  beach: { x: number; y: number };
}

/**
 * Linear-enough director for chapter 1. Exploration order before the
 * camp-return beat is free; climax beats stay gated.
 */
export class Phase1Director {
  public nightAmount = 0;

  private readonly ctx: Phase1Context;
  private save: Phase1Save;
  private playing = false;
  private nightFading = false;
  private silhouette: Sprite | null = null;
  private cratePhoto: StoryProp | null = null;
  private radioProp: StoryProp | null = null;
  private backpackProp: StoryProp | null = null;
  private treeProp: StoryProp | null = null;
  private campNearMs = 0;
  private afterSilhouetteMs = 0;
  private playTimeMs = 0;

  constructor(ctx: Phase1Context) {
    this.ctx = ctx;
    this.save = loadPhase1Save();
    // Session beats replay each load (camp also resets to level 1).
    if (!this.save.complete) {
      this.save.backpackDone = false;
      this.save.campSeen = false;
      this.save.radioDone = false;
    }
  }

  public get blocksWorldInteract(): boolean {
    return this.playing || this.ctx.overlay.busy || this.ctx.player.controlLocked;
  }

  public start(): void {
    this.ctx.camp.setSmoldering(!this.save.complete);
    this.placeBeach();
    this.placeCampProps();
    this.placeForest();
    this.restoreProgress();
    if (this.save.complete) {
      this.ctx.hud.setObjective("Исследуй остров.");
      return;
    }
    void this.runIntro();
  }

  public update(deltaMS: number): void {
    this.ctx.overlay.update(deltaMS, this.ctx.input);
    this.playTimeMs += deltaMS;

    if (this.nightFading) {
      this.nightAmount = Math.min(1, this.nightAmount + deltaMS / NIGHT_FADE_MS);
      if (this.nightAmount >= 1) this.nightFading = false;
    }

    if (!this.save.nightDone && this.playTimeMs >= AMBIENT_NIGHT_DELAY_MS) {
      this.beginNight();
    }

    if (this.save.complete) return;

    if (!this.playing) {
      const distCamp = this.distTo(this.ctx.camp.worldX, this.ctx.camp.worldY);
      if (!this.save.campSeen && distCamp < 80) void this.onReachCamp();

      const tile = this.ctx.islandMap.worldToTile(this.ctx.player.x, this.ctx.player.y);
      if (!this.save.forestEntered && this.ctx.islandMap.getTileAt(tile.tileX, tile.tileY) === TileType.WOODS) {
        this.save.forestEntered = true;
        this.persist();
        this.ctx.hud.setObjective(this.currentObjective());
      }

      if (this.save.changedPhotoDone && !this.save.nightDone) {
        this.beginNight();
      }

      if (this.save.nightDone && this.nightAmount > 0.55 && !this.save.silhouetteDone && distCamp < 100) {
        this.campNearMs += deltaMS;
        if (this.campNearMs > 1200) void this.runSilhouette();
      } else if (distCamp >= 100) {
        this.campNearMs = 0;
      }

      if (this.save.silhouetteDone && !this.save.finalRadioDone) {
        this.afterSilhouetteMs += deltaMS;
        if (distCamp < 80 && this.afterSilhouetteMs > 1200) void this.runFinalRadio();
      }
    }

    if (this.playing) return;
  }

  private persist(): void {
    persistPhase1Save(this.save);
  }

  private currentObjective(): string {
    if (!this.save.backpackDone) return "Осмотрись.\nНайди свои вещи.";
    if (!this.save.campSeen) return "Найди лагерь.";
    if (!this.save.radioDone) return "Осмотри палатку.";
    if (!this.save.mark0305Done) {
      return this.save.forestEntered ? "Исследуй лес." : "Не ходи в лес.";
    }
    if (!this.save.changedPhotoDone) return "Вернись в лагерь.";
    return "Дождись ночи.";
  }

  private restoreProgress(): void {
    if (this.save.radioDone) this.radioProp?.setPromptEnabled(false);
    if (this.save.mark0305Done) this.treeProp?.setPromptEnabled(false);
    if (this.save.mark0305Done && !this.save.changedPhotoDone) {
      this.cratePhoto?.setPromptEnabled(true);
      this.cratePhoto?.setDimmed(false);
    }
    if (this.save.changedPhotoDone) this.cratePhoto?.setVisible(false);
    if (this.save.changedPhotoDone) {
      this.nightAmount = this.save.nightDone ? 1 : 0.2;
      if (this.save.nightDone && !this.save.silhouetteDone) this.nightFading = true;
    }
    if (this.save.complete) this.nightAmount = 0.45;
  }

  private async runIntro(): Promise<void> {
    this.playing = true;
    this.ctx.player.controlLocked = true;
    this.ctx.player.lieDown();
    this.ctx.camera.snapTo({ x: this.ctx.player.x, y: this.ctx.player.y - TILE_SIZE / 2 });
    this.ctx.overlay.setFade(1, 1);

    await this.ctx.overlay.play([
      { type: "hud", visible: false },
      { type: "fade", alpha: 1, ms: 200 },
      { type: "wait", ms: 350 },
      { type: "run", fn: () => this.ctx.audio.playCreak() },
      { type: "wait", ms: 250 },
      { type: "run", fn: () => this.ctx.audio.playBranch() },
      { type: "wait", ms: 500 },
      thought("Удар... вода... холод...", 2800),
      { type: "wait", ms: 500 },
      thought("Корабль...? Нет — что-то рухнуло рядом.", 3000),
      { type: "wait", ms: 700 },
      {
        type: "run",
        fn: () => this.ctx.audio.playStatic(),
      },
      radioLine("...приём?..", 2200),
      { type: "wait", ms: 500 },
      radioLine("Если ты меня слышишь...", 2400),
      {
        type: "run",
        fn: () => this.ctx.audio.playStatic(),
      },
      radioLine("Пожалуйста... ответь.", 2400),
      { type: "wait", ms: 400 },
      radioLine("Не позволяй им—", 1800),
      {
        type: "run",
        fn: () => this.ctx.audio.playStatic(),
      },
      { type: "wait", ms: 900 },
      { type: "clear" },
      titleCard("ДЕНЬ 1", 2600),
      { type: "wait", ms: 400 },
      { type: "run", fn: () => this.ctx.player.playWake() },
      { type: "fade", alpha: 0, ms: 1200 },
      { type: "wait", ms: 900 },
      thought("Я ничего не помню.", 2600),
      { type: "wait", ms: 400 },
      thought("Где я?..", 2400),
      { type: "hud", visible: true },
      { type: "clear" },
    ]);

    this.save.introDone = true;
    this.persist();
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
  }

  private placeBeach(): void {
    const { beach, entityLayer, dynamicEntityLayer, islandPack } = this.ctx;
    const wreck = new Sprite(StoryArt.wreck());
    wreck.anchor.set(0.5, 1);
    wreck.scale.set(1.15);
    wreck.roundPixels = true;
    wreck.x = beach.x + 28;
    wreck.y = beach.y + 6;
    wreck.zIndex = wreck.y;
    entityLayer.addChild(wreck);

    if (islandPack) {
      const log = new Sprite(islandPack.log);
      log.anchor.set(0.5, 1);
      log.scale.set(0.32);
      log.rotation = -0.4;
      log.x = beach.x + 44;
      log.y = beach.y + 10;
      log.zIndex = log.y;
      log.roundPixels = true;
      entityLayer.addChild(log);
    }

    const bottle = new Sprite(StoryArt.bottle());
    bottle.anchor.set(0.5, 1);
    bottle.x = beach.x - 18;
    bottle.y = beach.y + 4;
    bottle.zIndex = bottle.y;
    bottle.roundPixels = true;
    entityLayer.addChild(bottle);

    const cloth = new Sprite(StoryArt.cloth());
    cloth.anchor.set(0.5, 1);
    cloth.x = beach.x + 10;
    cloth.y = beach.y - 8;
    cloth.zIndex = cloth.y;
    cloth.roundPixels = true;
    entityLayer.addChild(cloth);

    const bag = new Sprite(StoryArt.backpack());
    bag.anchor.set(0.5, 1);
    bag.scale.set(2);
    bag.roundPixels = true;
    const backpack = new StoryProp(beach.x - 6, beach.y - 14, "Рюкзак", () => void this.onBackpack(), 28);
    backpack.view.addChild(bag);
    dynamicEntityLayer.addChild(backpack.view);
    (backpack.view as Container & { storyCullExempt?: boolean }).storyCullExempt = true;
    this.ctx.interaction.register(backpack);
    this.backpackProp = backpack;
  }

  private placeCampProps(): void {
    const radioSprite = new Sprite(StoryArt.radio());
    radioSprite.anchor.set(0.5, 1);
    radioSprite.roundPixels = true;
    radioSprite.scale.set(storyTargetScale(radioSprite.texture, 22));
    const radio = new StoryProp(
      this.ctx.camp.worldX - 8,
      this.ctx.camp.worldY - 2,
      "Радио",
      () => void this.onRadio(),
      28,
    );
    radio.view.addChild(radioSprite);
    this.ctx.dynamicEntityLayer.addChild(radio.view);
    (radio.view as Container & { storyCullExempt?: boolean }).storyCullExempt = true;
    this.ctx.interaction.register(radio);
    this.radioProp = radio;

    const photoSprite = new Sprite(StoryArt.photo(false));
    photoSprite.anchor.set(0.5, 1);
    photoSprite.scale.set(storyTargetScale(photoSprite.texture, 18));
    photoSprite.roundPixels = true;
    const photo = new StoryProp(
      this.ctx.camp.crateWorldX,
      this.ctx.camp.crateWorldY - 2,
      "Фотография",
      () => void this.onMovedPhoto(),
      24,
    );
    photo.view.addChild(photoSprite);
    photo.setPromptEnabled(this.save.mark0305Done && !this.save.changedPhotoDone);
    photo.setDimmed(!this.save.mark0305Done || this.save.changedPhotoDone);
    this.ctx.dynamicEntityLayer.addChild(photo.view);
    (photo.view as Container & { storyCullExempt?: boolean }).storyCullExempt = true;
    this.ctx.interaction.register(photo);
    this.cratePhoto = photo;
  }

  private placeForest(): void {
    const spot = this.findInscriptionSpot();
    const marker = new Sprite(StoryArt.carvedBark());
    marker.anchor.set(0.5, 1);
    marker.roundPixels = true;
    const label = new Text({
      text: "НЕ ВСПОМИНАЙ",
      style: new TextStyle({
        fill: 0x1a120c,
        fontSize: 5,
        fontFamily: "Tahoma, sans-serif",
        fontWeight: "bold",
      }),
    });
    label.anchor.set(0.5, 1);
    label.y = -22;
    label.roundPixels = true;

    const tree = new StoryProp(spot.x, spot.y, "Дерево", () => void this.onCarvedTree(), 20);
    tree.view.addChild(marker);
    tree.view.addChild(label);
    (tree.view as Container & { storyCullExempt?: boolean }).storyCullExempt = true;
    this.ctx.dynamicEntityLayer.addChild(tree.view);
    this.ctx.interaction.register(tree);
    this.treeProp = tree;
  }

  private findInscriptionSpot(): { x: number; y: number } {
    const core = this.ctx.islandMap.findWoodsCore();
    const campTile = this.ctx.islandMap.worldToTile(this.ctx.camp.worldX, this.ctx.camp.worldY);
    let best: { x: number; y: number; score: number } | null = null;
    for (let r = 2; r < 28; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const tx = core.tileX + dx;
          const ty = core.tileY + dy;
          if (!this.ctx.collision.isWalkable(tx, ty)) continue;
          const tile = this.ctx.islandMap.getTileAt(tx, ty);
          if (tile !== TileType.WOODS && tile !== TileType.PATH) continue;
          let nearPath = tile === TileType.PATH;
          for (let oy = -1; oy <= 1 && !nearPath; oy++) {
            for (let ox = -1; ox <= 1 && !nearPath; ox++) {
              if (this.ctx.islandMap.getTileAt(tx + ox, ty + oy) === TileType.PATH) nearPath = true;
            }
          }
          if (!nearPath) continue;
          const dCamp = Math.abs(tx - campTile.tileX) + Math.abs(ty - campTile.tileY);
          const score = dCamp * 0.15 + r;
          if (!best || score < best.score) {
            const world = this.ctx.islandMap.tileToWorld(tx, ty);
            best = { x: world.worldX + TILE_SIZE / 2, y: world.worldY + TILE_SIZE, score };
          }
        }
      }
    }
    if (best) return { x: best.x, y: best.y };
    const world = this.ctx.islandMap.tileToWorld(core.tileX, core.tileY);
    return { x: world.worldX + TILE_SIZE / 2, y: world.worldY + TILE_SIZE };
  }

  private async onBackpack(): Promise<void> {
    if (this.playing || this.save.backpackDone) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    await this.ctx.overlay.play([
      { type: "inspectBackpack" },
      { type: "inspectPhoto", flipped: false },
      thought("Я знаю этих людей.", 2400),
      { type: "wait", ms: 350 },
      thought("Наверное...", 1800),
      { type: "wait", ms: 350 },
      thought("Но я не помню их.", 2600),
      { type: "clear" },
    ]);
    this.save.backpackDone = true;
    this.save.photoSeen = true;
    this.persist();
    this.backpackProp?.setVisible(false);
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
  }

  private async onReachCamp(): Promise<void> {
    if (this.playing || this.save.campSeen) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    this.save.campSeen = true;
    this.persist();
    await this.ctx.overlay.play([
      thought("Здесь кто-то был.", 2400),
      { type: "wait", ms: 400 },
      thought("Совсем недавно.", 2400),
      { type: "clear" },
    ]);
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
  }

  private async onRadio(): Promise<void> {
    if (this.playing || this.save.radioDone) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    this.ctx.audio.playStatic();
    await this.ctx.overlay.play([
      radioLine("КРРРРРРР...", 1600),
      radioLine("Ты проснулся.", 2200),
      heroLine("Кто это?", 1800),
      { type: "wait", ms: 400 },
      radioLine("Тебе не стоило возвращаться.", 2600),
      heroLine("Возвращаться?..", 1800),
      { type: "wait", ms: 350 },
      radioLine("Слушай внимательно.", 2000),
      { type: "wait", ms: 300 },
      radioLine("Не ходи в лес.", 2400),
      { type: "wait", ms: 500 },
      heroLine("Кто ты?..", 2200),
      { type: "clear" },
    ]);
    this.save.radioDone = true;
    this.persist();
    this.radioProp?.setPromptEnabled(false);
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
  }

  private async onCarvedTree(): Promise<void> {
    if (this.playing || this.save.mark0305Done) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    await this.ctx.overlay.play([
      thought("НЕ ВСПОМИНАЙ.", 2200),
      { type: "wait", ms: 300 },
      heroLine("0305...", 1800),
      { type: "wait", ms: 400 },
      thought("Я должен это помнить?", 2600),
      { type: "clear" },
    ]);
    this.save.mark0305Done = true;
    this.persist();
    this.treeProp?.setPromptEnabled(false);
    this.cratePhoto?.setPromptEnabled(true);
    this.cratePhoto?.setDimmed(false);
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
  }

  private async onMovedPhoto(): Promise<void> {
    if (this.playing || this.save.changedPhotoDone || !this.save.mark0305Done) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    await this.ctx.overlay.play([
      heroLine("Я не клал её сюда.", 2400),
      { type: "inspectPhoto", flipped: true },
      { type: "clear" },
    ]);
    this.save.changedPhotoDone = true;
    this.persist();
    this.cratePhoto?.setVisible(false);
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective(this.currentObjective());
    this.playing = false;
    this.beginNight();
  }

  private beginNight(): void {
    if (this.save.nightDone || this.nightFading) return;
    this.nightFading = true;
    this.save.nightDone = true;
    this.persist();
    this.ctx.hud.showToast("ДЕНЬ 1 — 23:48", 3200);
    this.ctx.hud.setObjective(null);
  }

  private async runSilhouette(): Promise<void> {
    if (this.playing || this.save.silhouetteDone) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    this.ctx.audio.playBranch();
    await this.ctx.overlay.play([{ type: "wait", ms: 900 }]);

    const pos = this.silhouettePos();
    const tex = this.ctx.player.silhouetteTexture ?? Texture.WHITE;
    const spr = new Sprite(tex);
    spr.anchor.set(0.5, 1);
    spr.tint = 0x000000;
    spr.alpha = 0.8;
    spr.x = pos.x;
    spr.y = pos.y;
    spr.zIndex = pos.y;
    this.ctx.dynamicEntityLayer.addChild(spr);
    this.silhouette = spr;
    this.ctx.camera.setOverride({ x: pos.x, y: pos.y - 10 });

    await this.ctx.overlay.play([
      { type: "wait", ms: 2800 },
      { type: "fade", alpha: 0.7, ms: 180 },
      {
        type: "run",
        fn: () => {
          this.silhouette?.destroy();
          this.silhouette = null;
          this.ctx.camera.setOverride(null);
        },
      },
      { type: "fade", alpha: 0, ms: 400 },
      heroLine("Что это было?..", 2400),
      { type: "clear" },
    ]);

    this.save.silhouetteDone = true;
    this.persist();
    this.ctx.player.unlockControl();
    this.playing = false;
  }

  private async runFinalRadio(): Promise<void> {
    if (this.playing || this.save.finalRadioDone) return;
    this.playing = true;
    this.ctx.player.controlLocked = true;
    this.ctx.audio.playStatic();
    await this.ctx.overlay.play([
      radioLine("КРРРРРРР...", 1400),
      radioLine("Если ты это слышишь...", 2400),
      { type: "wait", ms: 400 },
      radioLine("Значит, всё началось снова.", 2800),
      { type: "wait", ms: 600 },
      { type: "fade", alpha: 1, ms: 1000 },
      { type: "hud", visible: false },
      titleCard("КОНЕЦ ГЛАВЫ 1", 2800),
      titleCard("ПРОДОЛЖЕНИЕ СЛЕДУЕТ...", 2800),
      { type: "wait", ms: 400 },
      { type: "hud", visible: true },
      { type: "fade", alpha: 0, ms: 800 },
      { type: "clear" },
    ]);
    this.save.finalRadioDone = true;
    this.save.complete = true;
    this.persist();
    this.ctx.player.unlockControl();
    this.ctx.hud.setObjective("Исследуй остров.");
    this.playing = false;
  }

  private silhouettePos(): { x: number; y: number } {
    const wx = this.ctx.islandMap.woodlandCenter.x * TILE_SIZE;
    const wy = this.ctx.islandMap.woodlandCenter.y * TILE_SIZE;
    let dx = wx - this.ctx.camp.worldX;
    let dy = wy - this.ctx.camp.worldY;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    return {
      x: this.ctx.camp.worldX + dx * 118,
      y: this.ctx.camp.worldY + dy * 118,
    };
  }

  private distTo(x: number, y: number): number {
    return Math.hypot(this.ctx.player.x - x, this.ctx.player.y - y);
  }
}
