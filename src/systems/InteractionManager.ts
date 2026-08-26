import { InputManager } from "../core/InputManager";
import { INTERACT_KEY } from "../config/constants";
import { Interactable } from "../world/Interactable";

const CELL = 64;

/**
 * Tracks every registered `Interactable` in the world and, once per frame,
 * figures out which one (if any) is the player's current interaction
 * target — the nearest one within its own radius that currently has a
 * prompt to offer. Fires `interact()` on it when the interact key is
 * pressed. Callers just read back the prompt label to display in the HUD.
 *
 * Deliberately generic: it has no idea whether a target is a tree, a rock,
 * or the camp — that's exactly what lets this be reused later for NPCs,
 * chests, doors, and quest objects (see world/Interactable.ts).
 */
export class InteractionManager {
  private readonly targets: Interactable[] = [];
  private readonly cells = new Map<string, Interactable[]>();
  private current: Interactable | null = null;

  public register(target: Interactable): void {
    this.targets.push(target);
    const key = this.cellKey(target.worldX, target.worldY);
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    bucket.push(target);
  }

  public unregister(target: Interactable): void {
    const index = this.targets.indexOf(target);
    if (index !== -1) this.targets.splice(index, 1);
    const key = this.cellKey(target.worldX, target.worldY);
    const bucket = this.cells.get(key);
    if (!bucket) return;
    const i = bucket.indexOf(target);
    if (i !== -1) bucket.splice(i, 1);
  }

  /**
   * Call once per frame. Returns the prompt label to show (or null for
   * "no prompt"), so the caller can push it straight into the HUD.
   */
  public update(input: InputManager, playerWorldX: number, playerWorldY: number, allowInteract = true): string | null {
    this.current = this.findNearest(playerWorldX, playerWorldY);

    if (
      allowInteract &&
      this.current &&
      (input.consumeJustPressed(INTERACT_KEY) || input.consumeTouchInteract())
    ) {
      this.current.interact();
    }

    return this.current?.getPromptLabel() ?? null;
  }

  private cellKey(x: number, y: number): string {
    return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  }

  private findNearest(playerWorldX: number, playerWorldY: number): Interactable | null {
    let best: Interactable | null = null;
    let bestDistSq = Infinity;
    const cx = Math.floor(playerWorldX / CELL);
    const cy = Math.floor(playerWorldY / CELL);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = this.cells.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const target of bucket) {
          if (target.getPromptLabel() === null) continue;
          const ddx = target.worldX - playerWorldX;
          const ddy = target.worldY - playerWorldY;
          const distSq = ddx * ddx + ddy * ddy;
          if (distSq <= target.interactionRadius * target.interactionRadius && distSq < bestDistSq) {
            bestDistSq = distSq;
            best = target;
          }
        }
      }
    }

    return best;
  }
}
