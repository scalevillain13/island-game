/** Keys this game actually uses — preventDefault only fires for these, so browser shortcuts elsewhere still work. */
const HANDLED_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "KeyE",
]);

/**
 * Tracks currently-pressed keys (WASD + arrow keys + Space/Shift) and
 * exposes:
 *  - `getMovementVector()`: a normalized direction vector, for continuous
 *    movement.
 *  - `isKeyDown(code)`: raw held-state, for continuous actions like sprint.
 *  - `consumeJustPressed(code)`: edge-triggered "was this pressed since the
 *    last time I asked", for one-shot actions like jump — holding the key
 *    down doesn't repeatedly trigger it.
 *
 * Nothing here knows about the player or the game loop — it's a pure input
 * source that other code polls.
 */
export class InputManager {
  private pressed = new Set<string>();
  private justPressed = new Set<string>();
  private touchMove = { x: 0, y: 0 };
  private touchMoving = false;
  private touchInteractQueued = false;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (HANDLED_KEYS.has(e.code)) e.preventDefault(); // stop Space/arrows from scrolling the page

    if (!this.pressed.has(e.code)) {
      this.justPressed.add(e.code);
    }
    this.pressed.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  constructor() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  /** Virtual stick from TouchControls — same shape as keyboard movement. */
  public setTouchMovement(x: number, y: number, active: boolean): void {
    this.touchMove.x = x;
    this.touchMove.y = y;
    this.touchMoving = active;
  }

  public queueTouchInteract(): void {
    this.touchInteractQueued = true;
  }

  public consumeTouchInteract(): boolean {
    if (!this.touchInteractQueued) return false;
    this.touchInteractQueued = false;
    return true;
  }

  /** Returns a normalized {x, y} direction vector from -1..1 on each axis. */
  public getMovementVector(): { x: number; y: number } {
    if (this.touchMoving && (this.touchMove.x !== 0 || this.touchMove.y !== 0)) {
      return { x: this.touchMove.x, y: this.touchMove.y };
    }

    let x = 0;
    let y = 0;

    if (this.pressed.has("KeyA") || this.pressed.has("ArrowLeft")) x -= 1;
    if (this.pressed.has("KeyD") || this.pressed.has("ArrowRight")) x += 1;
    if (this.pressed.has("KeyW") || this.pressed.has("ArrowUp")) y -= 1;
    if (this.pressed.has("KeyS") || this.pressed.has("ArrowDown")) y += 1;

    if (x !== 0 && y !== 0) {
      const invLength = 1 / Math.sqrt(2);
      x *= invLength;
      y *= invLength;
    }

    return { x, y };
  }

  /** True while `code` is physically held down. Use for continuous actions (e.g. sprint). */
  public isKeyDown(code: string): boolean {
    return this.pressed.has(code);
  }

  /**
   * Edge-triggered check: returns true at most once per physical key press,
   * regardless of how long it's held or how infrequently this is polled.
   * Use for one-shot actions (e.g. jump) so holding the key doesn't spam it.
   */
  public consumeJustPressed(code: string): boolean {
    if (this.justPressed.has(code)) {
      this.justPressed.delete(code);
      return true;
    }
    return false;
  }

  /** Removes all event listeners. Call when the game/input source is torn down. */
  public destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    this.pressed.clear();
    this.justPressed.clear();
    this.touchMoving = false;
    this.touchInteractQueued = false;
  }
}
