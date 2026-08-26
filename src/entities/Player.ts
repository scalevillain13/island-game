import { AnimatedSprite, Graphics, Texture } from "pixi.js";
import { AssetLoader } from "../core/AssetLoader";
import { InputManager } from "../core/InputManager";
import { PLAYER_SPEED, TILE_SIZE } from "../config/constants";
import { CollisionGrid } from "../world/CollisionGrid";
import { clamp, sliceGrid } from "../utils/helpers";
import { Entity } from "./Entity";

/**
 * Facing. New survivor sheets are one row per file (12×24×24 walk frames).
 */
export enum Direction {
  Down = 0,
  Up = 1,
  Left = 2,
  Right = 3,
}

type AnimState = "idle" | "walk" | "wake";

const FRAME = 24;
const WALK_FRAMES = 12;
const WAKE_FRAMES = 6;

/** ~90ms per walk frame — 12-frame cycle. */
const MS_PER_WALK_FRAME = 90;
const WALK_ANIMATION_SPEED = (1000 / 60) / MS_PER_WALK_FRAME;
const SPRINT_ANIMATION_SPEED_MULTIPLIER = 1.5;

const PLACEHOLDER_SIZE = TILE_SIZE;
const PLACEHOLDER_COLOR = 0xffcc33;

const COLLISION_HALF_WIDTH = 6;

// --- Jump ---
const JUMP_KEY = "Space";
/** Cosmetic hop only — does NOT change collision/walkability. Height/duration tuned to feel snappy, not floaty. */
const JUMP_DURATION_MS = 380;
const JUMP_HEIGHT_PX = 9;

// --- Sprint / stamina ---
/** TODO(progression): expose an `increaseMaxStamina()` hook here once a leveling/upgrade system exists. */
const MAX_STAMINA = 100;
const STAMINA_DRAIN_PER_SEC = 26;
const STAMINA_REGEN_PER_SEC = 16;
const STAMINA_EXHAUSTED_UNTIL = 18;
const SPRINT_SPEED_MULTIPLIER = 1.6;

export class Player extends Entity {
  private readonly input: InputManager;
  private readonly collision: CollisionGrid;
  private readonly sprite: AnimatedSprite;
  private readonly shadow: Graphics;
  private readonly usingRealSprite: boolean;

  /** Per-direction frame arrays. */
  private readonly walkFrames?: Texture[][];
  private readonly idleFrames?: Texture[][];
  private readonly wakeFrames?: Texture[];

  public controlLocked = false;

  private direction: Direction = Direction.Down;
  private isMoving = false;
  private isSprinting = false;
  /** Avoids restarting the animation every frame — only reassigned when state/direction actually changes. */
  private currentAnimKey = "";

  private isJumping = false;
  private jumpElapsedMs = 0;

  private stamina = MAX_STAMINA;
  private staminaExhausted = false;

  constructor(input: InputManager, collision: CollisionGrid, startX: number, startY: number) {
    super();
    this.input = input;
    this.collision = collision;

    const walkDown = AssetLoader.get("playerWalkDown");
    const walkLeft = AssetLoader.get("playerWalkLeft");
    const walkRight = AssetLoader.get("playerWalkRight");
    const walkUp = AssetLoader.get("playerWalkUp");
    const wakeSheet = AssetLoader.get("playerWake");

    this.shadow = new Graphics();
    this.shadow.ellipse(0, -1, 7, 3).fill({ color: 0x000000, alpha: 0.35 });
    this.view.addChild(this.shadow);

    if (walkDown && walkLeft && walkRight && walkUp) {
      this.usingRealSprite = true;
      const down = sliceGrid(walkDown, FRAME, FRAME, WALK_FRAMES, 1)[0]!;
      const left = sliceGrid(walkLeft, FRAME, FRAME, WALK_FRAMES, 1)[0]!;
      const right = sliceGrid(walkRight, FRAME, FRAME, WALK_FRAMES, 1)[0]!;
      const up = sliceGrid(walkUp, FRAME, FRAME, WALK_FRAMES, 1)[0]!;
      this.walkFrames = [down, up, left, right];
      this.idleFrames = [[down[0]!], [up[0]!], [left[0]!], [right[0]!]];
      if (wakeSheet) {
        const lying = sliceGrid(wakeSheet, FRAME, FRAME, WAKE_FRAMES, 1)[0]!;
        // Death sheet: 0–2 standing, 3 falling, 4–5 lying. Wake plays that in reverse.
        this.wakeFrames = [lying[5]!, lying[4]!, lying[3]!, lying[2]!];
      }

      this.sprite = new AnimatedSprite(this.idleFrames[this.direction]!);
      this.sprite.loop = true;
    } else {
      console.warn("[Player] Spritesheet textures missing, using placeholder rectangle.");
      this.usingRealSprite = false;
      this.sprite = new AnimatedSprite([Texture.WHITE]);
      this.sprite.tint = PLACEHOLDER_COLOR;
      this.sprite.width = PLACEHOLDER_SIZE;
      this.sprite.height = PLACEHOLDER_SIZE;
    }

    // Anchor at bottom-center: (x, y) then represents the player's FEET
    // position in world space, not the sprite's top-left. This is what
    // makes Y-sorting against decorations correct and makes the character
    // feel grounded on its tile instead of floating with its center on it.
    this.sprite.anchor.set(0.5, 1);
    this.sprite.roundPixels = true;
    this.shadow.roundPixels = true;
    this.view.addChild(this.sprite);

    this.x = startX;
    this.y = startY;

    // TODO(equipment/appearance): once the player can change gear/color
    // variants, this is where you'd swap which spritesheet AssetLoader key
    // is used, rather than changing any logic below.
  }

  public update(deltaMS: number): void {
    if (this.controlLocked) {
      this.isMoving = false;
      if (this.currentAnimKey !== "wake" && this.currentAnimKey !== "lie") {
        this.updateAnimationState();
      }
      this.view.zIndex = this.y;
      return;
    }

    const movement = this.input.getMovementVector();
    this.isMoving = movement.x !== 0 || movement.y !== 0;

    if (this.isMoving) {
      this.direction = this.pickDirection(movement.x, movement.y);
    }

    const speed = this.updateSprintAndGetSpeed(deltaMS);

    const deltaSeconds = deltaMS / 1000;
    const dx = movement.x * speed * deltaSeconds;
    const dy = movement.y * speed * deltaSeconds;

    // Move each axis independently and check collision separately so the
    // player slides along coastline/walls instead of getting fully stuck
    // when moving diagonally into a corner.
    if (dx !== 0 && this.canStandAt(this.x + dx, this.y)) {
      this.x += dx;
    }
    if (dy !== 0 && this.canStandAt(this.x, this.y + dy)) {
      this.y += dy;
    }

    this.updateJump(deltaMS);
    this.updateAnimationState();

    // Y-sort: entities/decorations further "down" the screen (higher feet Y)
    // must draw in front of ones further "up". The shared sortable
    // container (see Game.ts) re-sorts by zIndex every frame.
    this.view.zIndex = this.y;

    // TODO(day-night cycle): tint `this.sprite` based on world lighting here.
  }

  public get moving(): boolean {
    return this.isMoving;
  }

  public lieDown(): void {
    this.controlLocked = true;
    this.isMoving = false;
    if (!this.wakeFrames) return;
    this.sprite.textures = [this.wakeFrames[0]!];
    this.sprite.gotoAndStop(0);
    this.currentAnimKey = "lie";
  }

  public unlockControl(): void {
    this.controlLocked = false;
    this.currentAnimKey = "";
    this.updateAnimationState();
  }

  public playWake(): void {
    if (!this.wakeFrames) return;
    this.controlLocked = true;
    this.sprite.textures = this.wakeFrames;
    this.sprite.animationSpeed = (1000 / 60) / 160;
    this.sprite.loop = false;
    this.sprite.gotoAndPlay(0);
    this.currentAnimKey = "wake";
    this.sprite.onComplete = () => {
      this.sprite.loop = true;
      this.currentAnimKey = "";
      this.updateAnimationState();
    };
  }

  public get silhouetteTexture(): Texture | undefined {
    return this.idleFrames?.[Direction.Down]?.[0];
  }

  public get facingDown(): boolean {
    return this.direction === Direction.Down;
  }

  /** Current stamina as a 0..1 ratio, for HUD display. */
  public getStaminaRatio(): number {
    return this.stamina / MAX_STAMINA;
  }

  /**
   * Handles sprint input + stamina drain/regen, and returns this frame's
   * movement speed. Sprint only actually applies while moving and while
   * stamina remains — it cuts out (rather than going negative) exactly
   * when stamina hits zero.
   */
  private updateSprintAndGetSpeed(deltaMS: number): number {
    const deltaSeconds = deltaMS / 1000;
    const wantsSprint = this.input.isKeyDown("ShiftLeft") || this.input.isKeyDown("ShiftRight");

    if (this.stamina >= STAMINA_EXHAUSTED_UNTIL) {
      this.staminaExhausted = false;
    }

    this.isSprinting =
      wantsSprint && this.isMoving && !this.staminaExhausted && this.stamina > 0;

    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - STAMINA_DRAIN_PER_SEC * deltaSeconds);
      if (this.stamina <= 0) this.staminaExhausted = true;
      return PLAYER_SPEED * SPRINT_SPEED_MULTIPLIER;
    }

    if (!wantsSprint) {
      this.stamina = Math.min(MAX_STAMINA, this.stamina + STAMINA_REGEN_PER_SEC * deltaSeconds);
    }
    return PLAYER_SPEED;
  }

  /**
   * Cosmetic hop: a parabolic vertical offset applied to the SPRITE only
   * (never to `this.x/y`, the logical feet position), so it never affects
   * collision, camera targeting, or Y-sort ordering — purely visual flair.
   */
  private updateJump(deltaMS: number): void {
    if (!this.isJumping && this.input.consumeJustPressed(JUMP_KEY)) {
      this.isJumping = true;
      this.jumpElapsedMs = 0;
    }

    if (!this.isJumping) return;

    this.jumpElapsedMs += deltaMS;
    const t = clamp(this.jumpElapsedMs / JUMP_DURATION_MS, 0, 1);
    const arc = Math.sin(t * Math.PI); // 0 -> 1 -> 0

    this.sprite.y = -arc * JUMP_HEIGHT_PX;
    // Shadow shrinks/lightens as the character rises, grows back on landing.
    const shadowScale = 1 - arc * 0.35;
    this.shadow.scale.set(shadowScale);
    this.shadow.alpha = 0.35 - arc * 0.15;

    if (t >= 1) {
      this.isJumping = false;
      this.jumpElapsedMs = 0;
      this.sprite.y = 0;
      this.shadow.scale.set(1);
      this.shadow.alpha = 0.35;
      this.currentAnimKey = ""; // force updateAnimationState() to re-sync idle/walk texture
    }
  }

  /**
   * Checks walkability across the player's whole feet footprint (left
   * corner, center, right corner), not just a single center point — see
   * COLLISION_HALF_WIDTH comment above for why.
   */
  private canStandAt(worldX: number, worldY: number): boolean {
    // Sample 1px above the exact feet line so standing precisely on a tile's
    // bottom edge doesn't accidentally sample the tile below it.
    const feetY = worldY - 1;
    const tileY = Math.floor(feetY / TILE_SIZE);

    const tileXLeft = Math.floor((worldX - COLLISION_HALF_WIDTH) / TILE_SIZE);
    const tileXRight = Math.floor((worldX + COLLISION_HALF_WIDTH) / TILE_SIZE);
    const tileXCenter = Math.floor(worldX / TILE_SIZE);

    return (
      this.collision.isWalkable(tileXLeft, tileY) &&
      this.collision.isWalkable(tileXRight, tileY) &&
      this.collision.isWalkable(tileXCenter, tileY)
    );
  }

  private pickDirection(vx: number, vy: number): Direction {
    // Diagonal input: face whichever axis has the larger component.
    if (Math.abs(vx) > Math.abs(vy)) {
      return vx > 0 ? Direction.Right : Direction.Left;
    }
    return vy > 0 ? Direction.Down : Direction.Up;
  }

  /**
   * Directional state machine: jump-<dir> takes priority while airborne;
   * otherwise walk-<dir> while actively moving, otherwise idle-<dir> using
   * the last direction faced (never snaps back to a default facing). Only
   * touches the AnimatedSprite when the resolved (state, direction) pair
   * actually changes, so the animation doesn't restart/stutter every frame.
   */
  private updateAnimationState(): void {
    if (!this.usingRealSprite || !this.walkFrames || !this.idleFrames) return;

    if (this.currentAnimKey === "wake" || this.currentAnimKey === "lie") return;
    const state: AnimState = this.isMoving ? "walk" : "idle";
    const key = `${state}-${this.direction}`;

    if (key !== this.currentAnimKey) {
      this.currentAnimKey = key;
      if (state === "walk") {
        this.sprite.textures = this.walkFrames[this.direction]!;
        this.sprite.play();
      } else {
        this.sprite.textures = this.idleFrames[this.direction]!;
        this.sprite.gotoAndStop(0);
      }
    }

    // Updated every frame (not just on state change) so toggling sprint
    // speeds the walk cycle up/down immediately without resetting textures
    // (which would otherwise snap the animation back to frame 0).
    if (state === "walk") {
      this.sprite.animationSpeed = WALK_ANIMATION_SPEED * (this.isSprinting ? SPRINT_ANIMATION_SPEED_MULTIPLIER : 1);
    }
  }
}
