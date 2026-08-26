import { Graphics, Sprite, Text, TextStyle, Texture } from "pixi.js";
import { RESOURCE_INTERACTION_RADIUS } from "../config/constants";
import { Interactable } from "../world/Interactable";
import { ResourceInventory, ResourceType } from "../state/ResourceInventory";
import { SplitTree } from "../world/IslandPack";
import { Entity } from "./Entity";

export interface ResourceNodeConfig {
  resourceType: ResourceType;
  yieldAmount: number;
  respawnMs: number;
  scale: number;
  /** How many explicit E presses are required to fully harvest. Trees use 4; rocks/bushes use 1. */
  hitsToHarvest: number;
  /** Bushes get a couple of small berry dots painted on so they read as "berry bush". */
  hasBerries?: boolean;
  /** Single-sprite nodes (rocks, bushes). Ignored when `tree` is set. */
  texture?: Texture;
  /** Shown while depleted (e.g. a cut stump). Rocks/bushes omit this and simply hide. */
  depletedTexture?: Texture;
  /** Split trunk/foliage so wind sway and hit-shake only move the canopy. */
  tree?: SplitTree;
  /** Tiny glint so gatherable rocks read as distinct from decorative pebbles. */
  showGatherHint?: boolean;
  /** Called once the harvest fade finishes (collision can drop then). */
  onFullyHarvested?: () => void;
  /** Called when a depleted node respawns. */
  onRespawned?: () => void;
  /** Visual-only tree/prop — no E prompt, no resources. */
  decorative?: boolean;
}

const FOLIAGE_HIT_SHAKE_MS = 180;
const FOLIAGE_HIT_SHAKE_RAD = 0.07;
const HARVEST_FADE_MS = 280;
const POP_IN_DURATION_MS = 260;
const FLOATING_TEXT_DURATION_MS = 800;
const FLOATING_TEXT_RISE_PX = 12;

const PROMPT_LABEL = "Собрать";

const RESOURCE_DISPLAY_NAME: Record<ResourceType, string> = {
  wood: "ДЕРЕВО",
  stone: "КАМЕНЬ",
  berries: "ЯГОДЫ",
};

const FLOATING_TEXT_STYLE = new TextStyle({
  fill: 0xfff2a8,
  fontSize: 8,
  fontFamily: "monospace",
  fontWeight: "bold",
  stroke: { color: 0x000000, width: 2 },
});

const BERRY_OFFSETS: ReadonlyArray<[number, number]> = [
  [-3, -9],
  [2, -11],
  [-1, -6],
  [4, -7],
];

/**
 * A gatherable world object (tree / rock / bush). Implements `Interactable`
 * so the generic InteractionManager can pick it up — gathering only ever
 * happens on an explicit E press (see systems/InteractionManager.ts), never
 * on proximity or collision.
 *
 * Trees keep trunk and foliage as separate sprites: the trunk stays
 * pinned; only the canopy sways in the wind and reacts to hits.
 */
export class ResourceNode extends Entity implements Interactable {
  public readonly interactionRadius = RESOURCE_INTERACTION_RADIUS;
  public readonly decorative: boolean;

  private readonly config: ResourceNodeConfig;
  private readonly inventory: ResourceInventory;

  private readonly body: Sprite | null;
  private readonly trunk: Sprite | null;
  private readonly foliage: Sprite | null;
  private readonly stump: Sprite | null;
  private readonly berries: Graphics | null;
  private readonly hint: Graphics | null;
  private readonly chipPool: Graphics[] = [];

  private depleted = false;
  private hitsDone = 0;
  private respawnRemainingMs = 0;
  private hitShakeRemainingMs = 0;
  private harvestFadeRemainingMs = 0;
  private popInRemainingMs = 0;
  private windTimeMs = 0;
  private readonly windPhase: number;
  private readonly windSpeedA: number;
  private readonly windSpeedB: number;
  private readonly windSpeedC: number;
  private readonly foliageBaseY: number;

  private floatingTexts: Array<{ text: Text; elapsedMs: number }> = [];
  private activeChips: Array<{ g: Graphics; vx: number; vy: number; life: number; max: number }> = [];

  constructor(
    inventory: ResourceInventory,
    worldX: number,
    worldY: number,
    config: ResourceNodeConfig,
    windSeed: number,
  ) {
    super();
    this.inventory = inventory;
    this.config = config;
    this.decorative = config.decorative === true;
    this.x = worldX;
    this.y = worldY;
    this.view.zIndex = worldY;

    this.windPhase = windSeed * Math.PI * 2;
    this.windSpeedA = 0.00095 + windSeed * 0.00028;
    this.windSpeedB = 0.00155 + (1 - windSeed) * 0.00032;
    this.windSpeedC = 0.00042 + windSeed * 0.00018;

    if (config.tree) {
      this.trunk = new Sprite(config.tree.trunk);
      this.trunk.anchor.set(0.5, 1);
      this.trunk.scale.set(config.scale);
      this.trunk.roundPixels = true;
      this.view.addChild(this.trunk);

      this.foliage = new Sprite(config.tree.foliage);
      this.foliage.anchor.set(0.5, config.tree.foliagePivotY / config.tree.height);
      this.foliage.scale.set(config.scale);
      // Pivot sits at the trunk-join; keep the sprite's feet aligned with the trunk.
      this.foliageBaseY = -(config.tree.height - config.tree.foliagePivotY) * config.scale;
      this.foliage.y = this.foliageBaseY;
      this.foliage.alpha = 1;
      this.view.addChild(this.foliage);

      this.body = null;
    } else {
      this.body = new Sprite(config.texture);
      this.body.anchor.set(0.5, 1);
      this.body.scale.set(config.scale);
      this.body.roundPixels = true;
      this.view.addChild(this.body);
      this.trunk = null;
      this.foliage = null;
      this.foliageBaseY = 0;
    }

    if (config.depletedTexture) {
      this.stump = new Sprite(config.depletedTexture);
      this.stump.anchor.set(0.5, 1);
      this.stump.scale.set(0.7);
      this.stump.roundPixels = true;
      this.stump.visible = false;
      this.view.addChild(this.stump);
    } else {
      this.stump = null;
    }

    if (config.hasBerries) {
      this.berries = new Graphics();
      for (const [bx, by] of BERRY_OFFSETS) {
        this.berries.circle(bx, by, 1).fill({ color: 0xc23b4a, alpha: 0.95 });
      }
      this.view.addChild(this.berries);
    } else {
      this.berries = null;
    }

    if (config.showGatherHint) {
      this.hint = new Graphics();
      this.hint.circle(0, -10, 1.2).fill({ color: 0xfff2a8, alpha: 0.85 });
      this.hint.roundPixels = true;
      this.view.addChild(this.hint);
    } else {
      this.hint = null;
    }

    for (let i = 0; i < 4; i++) {
      const chip = new Graphics();
      chip.rect(-1, -1, 2, 2).fill(0x8a6440);
      chip.visible = false;
      this.view.addChild(chip);
      this.chipPool.push(chip);
    }
  }

  public get worldX(): number {
    return this.x;
  }
  public get worldY(): number {
    return this.y;
  }

  public getPromptLabel(): string | null {
    return this.depleted || this.decorative ? null : PROMPT_LABEL;
  }

  /** Respawn / harvest fade must tick even while the sprite is culled. */
  public get needsOffscreenUpdate(): boolean {
    return this.depleted || this.harvestFadeRemainingMs > 0 || this.hitShakeRemainingMs > 0;
  }

  public interact(): void {
    if (this.depleted || this.decorative) return;

    this.inventory.add(this.config.resourceType, this.config.yieldAmount);
    this.spawnFloatingText(`+${this.config.yieldAmount} ${RESOURCE_DISPLAY_NAME[this.config.resourceType]}`);
    this.hitShakeRemainingMs = FOLIAGE_HIT_SHAKE_MS;
    this.spawnChips();
    this.hitsDone += 1;

    if (this.hitsDone >= this.config.hitsToHarvest) {
      this.beginHarvest();
    }
  }

  public update(deltaMS: number): void {
    if (this.depleted) {
      this.respawnRemainingMs -= deltaMS;
      if (this.respawnRemainingMs <= 0) this.respawn();
    }

    this.updateHarvestFade(deltaMS);
    this.updateChips(deltaMS);
    this.updateFloatingTexts(deltaMS);
    this.updateHitShake(deltaMS);

    if (!this.view.renderable) return;

    this.windTimeMs += deltaMS;
    this.updateWind();
    this.updatePopIn(deltaMS);
    this.updateHint();
  }

  /**
   * Layered, time-based canopy sway. Two slow sines at incommensurate
   * frequencies so the motion doesn't read as a mechanical metronome.
   * Amplitude is tiny — a breeze, not a rotation of the whole tree.
   */
  private updateWind(): void {
    if (!this.foliage || this.depleted) return;
    const t = this.windTimeMs;
    const primary = Math.sin(t * this.windSpeedA + this.windPhase);
    const secondary = Math.sin(t * this.windSpeedB + this.windPhase * 1.7);
    const tertiary = Math.sin(t * this.windSpeedC + this.windPhase * 0.55);
    this.foliage.rotation = primary * 0.022 + secondary * 0.01 + tertiary * 0.006;
    this.foliage.x = primary * 0.32 + secondary * 0.12;
    this.foliage.y = this.foliageBaseY;
  }

  private updateHitShake(deltaMS: number): void {
    if (this.hitShakeRemainingMs <= 0) return;
    this.hitShakeRemainingMs -= deltaMS;
    const t = Math.max(0, this.hitShakeRemainingMs / FOLIAGE_HIT_SHAKE_MS);
    const kick = Math.sin(t * Math.PI * 4) * FOLIAGE_HIT_SHAKE_RAD * t;
    if (this.foliage) this.foliage.rotation += kick;
  }

  private beginHarvest(): void {
    this.depleted = true;
    this.respawnRemainingMs = this.config.respawnMs;
    this.harvestFadeRemainingMs = HARVEST_FADE_MS;
    if (this.hint) this.hint.visible = false;
    if (this.berries) this.berries.visible = false;
  }

  private updateHarvestFade(deltaMS: number): void {
    if (this.harvestFadeRemainingMs <= 0) return;
    this.harvestFadeRemainingMs -= deltaMS;
    const t = Math.max(0, this.harvestFadeRemainingMs / HARVEST_FADE_MS);
    if (this.foliage) this.foliage.alpha = t;
    if (this.trunk) this.trunk.alpha = t;
    if (this.body) this.body.alpha = t;

    if (t <= 0) {
      if (this.foliage) this.foliage.visible = false;
      if (this.trunk) this.trunk.visible = false;
      if (this.body) this.body.visible = false;
      if (this.stump) {
        this.stump.visible = true;
        this.stump.alpha = 1;
        this.popInRemainingMs = POP_IN_DURATION_MS;
      }
      this.config.onFullyHarvested?.();
    }
  }

  private respawn(): void {
    this.depleted = false;
    this.hitsDone = 0;
    this.harvestFadeRemainingMs = 0;
    if (this.stump) this.stump.visible = false;
    if (this.foliage) {
      this.foliage.visible = true;
      this.foliage.alpha = 1;
    }
    if (this.trunk) {
      this.trunk.visible = true;
      this.trunk.alpha = 1;
    }
    if (this.body) {
      this.body.visible = true;
      this.body.alpha = 1;
    }
    if (this.berries) this.berries.visible = true;
    if (this.hint) this.hint.visible = true;
    this.popInRemainingMs = POP_IN_DURATION_MS;
    this.config.onRespawned?.();
  }

  private updatePopIn(deltaMS: number): void {
    if (this.popInRemainingMs <= 0) {
      if (this.stump) this.stump.scale.set(0.7);
      return;
    }
    this.popInRemainingMs -= deltaMS;
    const t = Math.max(0, this.popInRemainingMs / POP_IN_DURATION_MS);
    const s = 0.82 + 0.18 * (1 - t);
    if (this.stump && this.stump.visible) this.stump.scale.set(0.7 * s);
    if (!this.depleted && this.body) this.body.scale.set(this.config.scale * s);
  }

  private updateHint(): void {
    if (!this.hint || this.depleted) return;
    this.hint.alpha = 0.45 + Math.sin(this.windTimeMs * 0.004) * 0.25;
  }

  private spawnChips(): void {
    if (this.config.resourceType !== "wood") return;
    let spawned = 0;
    for (const g of this.chipPool) {
      if (g.visible) continue;
      const angle = -1.2 + spawned * 0.7;
      this.activeChips.push({
        g,
        vx: Math.cos(angle) * 18,
        vy: -28 - spawned * 6,
        life: 0,
        max: 420,
      });
      g.visible = true;
      g.alpha = 1;
      g.x = 0;
      g.y = -12;
      spawned++;
      if (spawned >= 3) break;
    }
  }

  private updateChips(deltaMS: number): void {
    if (this.activeChips.length === 0) return;
    const dt = deltaMS / 1000;
    this.activeChips = this.activeChips.filter((chip) => {
      chip.life += deltaMS;
      chip.vy += 70 * dt;
      chip.g.x += chip.vx * dt;
      chip.g.y += chip.vy * dt;
      chip.g.alpha = 1 - chip.life / chip.max;
      if (chip.life >= chip.max) {
        chip.g.visible = false;
        return false;
      }
      return true;
    });
  }

  private updateFloatingTexts(deltaMS: number): void {
    if (this.floatingTexts.length === 0) return;
    const height = this.foliage?.height ?? this.body?.height ?? 16;

    for (const entry of this.floatingTexts) {
      entry.elapsedMs += deltaMS;
      const t = Math.min(1, entry.elapsedMs / FLOATING_TEXT_DURATION_MS);
      entry.text.y = -height - 4 - t * FLOATING_TEXT_RISE_PX;
      entry.text.alpha = 1 - t;
    }

    this.floatingTexts = this.floatingTexts.filter((entry) => {
      const done = entry.elapsedMs >= FLOATING_TEXT_DURATION_MS;
      if (done) {
        this.view.removeChild(entry.text);
        entry.text.destroy();
      }
      return !done;
    });
  }

  private spawnFloatingText(label: string): void {
    const height = this.foliage?.height ?? this.body?.height ?? 16;
    const text = new Text({ text: label, style: FLOATING_TEXT_STYLE });
    text.anchor.set(0.5, 1);
    text.x = 0;
    text.y = -height - 4;
    text.roundPixels = true;
    this.view.addChild(text);
    this.floatingTexts.push({ text, elapsedMs: 0 });
  }
}
