import { Container } from "pixi.js";
import { CAMERA_LERP } from "../config/constants";
import { clamp, smoothFactor } from "../utils/helpers";
import { WorldView } from "./IslandMap";

export interface CameraTarget {
  x: number;
  y: number;
}

/**
 * Smoothly follows a target by moving/pivoting the given world container.
 * The container is expected to hold everything that should scroll (the
 * island map, entities, etc). Position is clamped so the camera never
 * shows area outside the map bounds.
 */
export class Camera {
  private readonly worldContainer: Container;
  private viewportWidth: number;
  private viewportHeight: number;
  private readonly mapPixelWidth: number;
  private readonly mapPixelHeight: number;

  public followEnabled = true;
  private overrideTarget: CameraTarget | null = null;
  private currentX = 0;
  private currentY = 0;

  constructor(
    worldContainer: Container,
    viewportWidth: number,
    viewportHeight: number,
    mapPixelWidth: number,
    mapPixelHeight: number,
    startTarget: CameraTarget,
  ) {
    this.worldContainer = worldContainer;
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.mapPixelWidth = mapPixelWidth;
    this.mapPixelHeight = mapPixelHeight;
    this.currentX = startTarget.x;
    this.currentY = startTarget.y;
    this.apply();
  }

  /** Call on window resize so clamping stays correct for the new viewport size. */
  public resize(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.apply();
  }

  /** Advances the camera one frame towards `target` (or an override focus). */
  public update(target: CameraTarget, deltaMS: number): void {
    const goal = this.overrideTarget ?? target;
    if (!this.followEnabled && !this.overrideTarget) {
      this.apply();
      return;
    }
    const t = smoothFactor(CAMERA_LERP, deltaMS);
    this.currentX += (goal.x - this.currentX) * t;
    this.currentY += (goal.y - this.currentY) * t;
    this.apply();
  }

  public snapTo(target: CameraTarget): void {
    this.currentX = target.x;
    this.currentY = target.y;
    this.apply();
  }

  public setOverride(target: CameraTarget | null): void {
    this.overrideTarget = target;
  }

  /** Visible world-pixel rectangle (plus optional margin) after camera clamp. */
  public getWorldView(marginPx = 0): WorldView {
    const { x, y } = this.focusPoint();
    const halfW = this.viewportWidth / 2;
    const halfH = this.viewportHeight / 2;
    return {
      left: x - halfW - marginPx,
      top: y - halfH - marginPx,
      right: x + halfW + marginPx,
      bottom: y + halfH + marginPx,
    };
  }

  /** Positions the world container so `current` sits at the center of the viewport, clamped to map bounds. */
  private apply(): void {
    const halfW = this.viewportWidth / 2;
    const halfH = this.viewportHeight / 2;
    const { x, y } = this.focusPoint();
    this.worldContainer.x = -x + halfW;
    this.worldContainer.y = -y + halfH;
  }

  private focusPoint(): { x: number; y: number } {
    const halfW = this.viewportWidth / 2;
    const halfH = this.viewportHeight / 2;
    const x =
      this.mapPixelWidth <= this.viewportWidth
        ? this.mapPixelWidth / 2
        : clamp(this.currentX, halfW, this.mapPixelWidth - halfW);
    const y =
      this.mapPixelHeight <= this.viewportHeight
        ? this.mapPixelHeight / 2
        : clamp(this.currentY, halfH, this.mapPixelHeight - halfH);
    return { x, y };
  }
}
