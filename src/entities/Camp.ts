import { AnimatedSprite, Graphics, Sprite, Texture } from "pixi.js";
import { AssetLoader } from "../core/AssetLoader";
import { CAMP_INTERACTION_RADIUS } from "../config/constants";
import { buildCampfireLayers, IslandPackTextures } from "../world/IslandPack";
import { Interactable } from "../world/Interactable";
import { Entity } from "./Entity";

const PROMPT_LABEL = "Лагерь";

const FIRE_SCALE = 0.52;
const FIRE_FRAME_MS = 140;
const TENT_SCALE = 0.48;
const CRATE_SCALE = 0.7;
const UPGRADE_FX_DURATION_MS = 700;

/**
 * The player's home base. Visuals are parented to a single unmoving camp
 * root (`this.view`) so flame animation can never translate the camp.
 *
 * Level 1: unlit pit + tent (abandoned camp).
 * Level 2: same world anchor; pit stays put, flame overlay plays, crate
 * appears. Nothing is spawned on top of Level 1.
 *
 * Camp level is session-only: never written to localStorage. Every page
 * load constructs a fresh Level 1 camp; upgrades work until refresh.
 */
export class Camp extends Entity implements Interactable {
  public readonly interactionRadius = CAMP_INTERACTION_RADIUS;

  private level: 1 | 2 = 1;
  private readonly onInteractCallback: () => void;

  private readonly fireBase: Sprite;
  private readonly flame: AnimatedSprite;
  private readonly flameIsOverlay: boolean;
  private readonly glow: Graphics;
  private readonly tent: Sprite | null;
  private readonly crate: Sprite | null;
  private readonly log: Sprite | null;
  private readonly fence: Sprite | null;
  private readonly upgradeFx = new Graphics();
  private readonly embers: Graphics[] = [];

  private smoldering = false;
  private glowPhase = 0;
  private flameElapsedMs = 0;
  private emberCooldownMs = 0;
  private upgradeFxRemainingMs = 0;
  private emberState: Array<{ g: Graphics; x: number; y: number; vy: number; life: number; max: number }> = [];

  constructor(worldX: number, worldY: number, onInteract: () => void, pack: IslandPackTextures | undefined) {
    super();
    this.x = worldX;
    this.y = worldY;
    this.view.zIndex = worldY;
    this.onInteractCallback = onInteract;

    this.glow = new Graphics();
    this.glow.circle(0, -6, 10).fill({ color: 0xff9a4d, alpha: 1 });
    this.glow.alpha = 0;
    this.glow.eventMode = "none";
    this.view.addChild(this.glow);

    const layers = buildCampfireLayers(AssetLoader.get("campfireSheet"));
    const baseTex = layers?.base ?? Texture.WHITE;
    const flameFrames = layers?.flameFrames?.length ? layers.flameFrames : [baseTex];
    this.flameIsOverlay = layers?.flameIsOverlay ?? false;

    this.fireBase = new Sprite(baseTex);
    this.fireBase.anchor.set(0.5, 1);
    this.fireBase.scale.set(FIRE_SCALE);
    this.fireBase.roundPixels = true;
    this.view.addChild(this.fireBase);

    this.flame = new AnimatedSprite(flameFrames);
    this.flame.anchor.set(0.5, 1);
    this.flame.scale.set(FIRE_SCALE);
    this.flame.roundPixels = true;
    this.flame.loop = true;
    this.flame.autoUpdate = false;
    this.flame.visible = false;
    this.view.addChild(this.flame);

    for (let i = 0; i < 3; i++) {
      const ember = new Graphics();
      ember.rect(0, 0, 1, 1).fill(0xffc36a);
      ember.visible = false;
      ember.eventMode = "none";
      this.view.addChild(ember);
      this.embers.push(ember);
    }

    if (pack) {
      this.log = new Sprite(pack.log);
      this.log.anchor.set(0.5, 1);
      this.log.scale.set(0.35);
      this.log.x = -18;
      this.log.y = 2;
      this.log.roundPixels = true;
      this.view.addChild(this.log);

      this.tent = new Sprite(pack.tent);
      this.tent.anchor.set(0.5, 1);
      this.tent.scale.set(TENT_SCALE);
      this.tent.x = 22;
      this.tent.y = 1;
      this.tent.roundPixels = true;
      this.view.addChild(this.tent);

      this.fence = new Sprite(pack.fence);
      this.fence.anchor.set(0.5, 1);
      this.fence.scale.set(0.45);
      this.fence.x = 40;
      this.fence.y = 2;
      this.fence.roundPixels = true;
      this.fence.visible = false;
      this.view.addChild(this.fence);

      this.crate = new Sprite(pack.crate);
      this.crate.anchor.set(0.5, 1);
      this.crate.scale.set(CRATE_SCALE);
      this.crate.x = -22;
      this.crate.y = 1;
      this.crate.roundPixels = true;
      this.crate.visible = false;
      this.view.addChild(this.crate);
    } else {
      this.tent = null;
      this.crate = null;
      this.log = null;
      this.fence = null;
    }

    this.view.addChild(this.upgradeFx);
    this.applyLevelVisuals();
  }

  public get worldX(): number {
    return this.x;
  }
  public get worldY(): number {
    return this.y;
  }
  public get currentLevel(): 1 | 2 {
    return this.level;
  }
  public get isSmoldering(): boolean {
    return this.smoldering && this.level === 1;
  }
  public get isFireAudible(): boolean {
    return this.level >= 2 || this.smoldering;
  }
  public get crateWorldX(): number {
    return this.x - 22;
  }
  public get crateWorldY(): number {
    return this.y + 1;
  }
  public get tentWorldX(): number {
    return this.x + 22;
  }
  public get tentWorldY(): number {
    return this.y + 1;
  }

  public setSmoldering(on: boolean): void {
    this.smoldering = on;
    this.applyLevelVisuals();
  }

  public getPromptLabel(): string | null {
    return PROMPT_LABEL;
  }

  public interact(): void {
    this.onInteractCallback();
  }

  public resetToLevel1(): void {
    this.level = 1;
    this.applyLevelVisuals();
  }

  public upgradeToLevel2(): void {
    if (this.level >= 2) return;
    this.level = 2;
    this.applyLevelVisuals();
    this.upgradeFxRemainingMs = UPGRADE_FX_DURATION_MS;
  }

  public update(deltaMS: number): void {
    if (this.level === 2) {
      this.glowPhase += deltaMS * 0.005;
      this.glow.alpha = 0.1 + Math.sin(this.glowPhase) * 0.025;
      this.updateFlame(deltaMS);
      this.updateEmbers(deltaMS);
    } else if (this.smoldering) {
      this.glowPhase += deltaMS * 0.003;
      this.glow.alpha = 0.035 + Math.sin(this.glowPhase) * 0.012;
      this.updateFlame(deltaMS);
    }
    this.updateUpgradeFx(deltaMS);
  }

  private applyLevelVisuals(): void {
    const lit = this.level === 2;
    const warm = lit || this.smoldering;

    this.fireBase.visible = true;
    this.flame.visible = warm;
    this.flame.alpha = lit ? 1 : 0.45;
    if (warm) {
      if (!this.flameIsOverlay && lit) this.fireBase.visible = false;
      this.flame.gotoAndStop(0);
      this.flameElapsedMs = 0;
    } else {
      this.glow.alpha = 0;
      for (const ember of this.embers) ember.visible = false;
      this.emberState = [];
    }

    if (this.tent) this.tent.visible = true;
    if (this.crate) this.crate.visible = true;
    if (this.fence) this.fence.visible = lit;
    if (this.log) this.log.visible = true;
  }

  private updateFlame(deltaMS: number): void {
    this.flameElapsedMs += deltaMS;
    while (this.flameElapsedMs >= FIRE_FRAME_MS) {
      this.flameElapsedMs -= FIRE_FRAME_MS;
      const next = (this.flame.currentFrame + 1) % this.flame.textures.length;
      this.flame.gotoAndStop(next);
    }
  }

  private updateEmbers(deltaMS: number): void {
    const dt = deltaMS / 1000;
    this.emberState = this.emberState.filter((e) => {
      e.life += deltaMS;
      e.y += e.vy * dt;
      e.g.x = e.x;
      e.g.y = e.y;
      e.g.alpha = 1 - e.life / e.max;
      if (e.life >= e.max) {
        e.g.visible = false;
        return false;
      }
      return true;
    });

    this.emberCooldownMs -= deltaMS;
    if (this.emberState.length >= 3 || this.emberCooldownMs > 0) return;

    const g = this.embers.find((e) => !e.visible);
    if (!g) return;
    this.emberCooldownMs = 380;
    const x = Math.sin(this.glowPhase * 3.7) * 3;
    this.emberState.push({
      g,
      x,
      y: -10,
      vy: -10 - Math.abs(Math.sin(this.glowPhase)) * 6,
      life: 0,
      max: 420,
    });
    g.visible = true;
    g.alpha = 0.85;
    g.x = x;
    g.y = -10;
  }

  private updateUpgradeFx(deltaMS: number): void {
    if (this.upgradeFxRemainingMs <= 0) {
      this.upgradeFx.clear();
      return;
    }
    this.upgradeFxRemainingMs -= deltaMS;
    const t = Math.max(0, this.upgradeFxRemainingMs / UPGRADE_FX_DURATION_MS);
    this.upgradeFx.clear();
    this.upgradeFx.circle(0, -8, (1 - t) * 18).stroke({ color: 0xfff2a8, width: 1.5, alpha: t * 0.7 });
  }
}
