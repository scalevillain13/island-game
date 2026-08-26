import { InputManager } from "../core/InputManager";

const JOYSTICK_SIZE = 112;
const KNOB_SIZE = 44;
const DEAD_ZONE = 0.12;

/**
 * On-screen joystick (left) and interact button (right) for phones/tablets.
 * Feeds the same InputManager the keyboard uses so Player/Interaction code
 * stays unchanged.
 */
export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly joystick: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private readonly interactBtn: HTMLButtonElement;
  private readonly input: InputManager;

  private activePointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private visible = false;

  constructor(mountEl: HTMLElement, input: InputManager) {
    this.input = input;
    this.root = document.createElement("div");
    this.root.id = "touch-controls";
    this.root.innerHTML = `
      <div class="touch-joy" aria-hidden="true"><div class="touch-knob"></div></div>
      <button type="button" class="touch-interact" aria-label="Взаимодействие">E</button>
    `;
    mountEl.appendChild(this.root);

    this.joystick = this.root.querySelector(".touch-joy") as HTMLDivElement;
    this.knob = this.root.querySelector(".touch-knob") as HTMLDivElement;
    this.interactBtn = this.root.querySelector(".touch-interact") as HTMLButtonElement;

    this.joystick.addEventListener("pointerdown", this.onJoyDown);
    this.interactBtn.addEventListener("pointerdown", this.onInteract);

    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const narrow = Math.min(window.innerWidth, window.innerHeight) < 900;
    this.setVisible(coarse || narrow);
    window.matchMedia("(pointer: coarse)").addEventListener("change", (e) => {
      this.setVisible(e.matches || Math.min(window.innerWidth, window.innerHeight) < 900);
    });
    window.addEventListener("resize", this.onResize);
    this.onResize();
  }

  private readonly onResize = (): void => {
    const narrow = Math.min(window.innerWidth, window.innerHeight) < 900;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    if (coarse || narrow) this.setVisible(true);
  };

  private setVisible(on: boolean): void {
    this.visible = on;
    this.root.style.display = on ? "block" : "none";
    if (!on) this.resetJoystick();
  }

  private readonly onJoyDown = (e: PointerEvent): void => {
    if (!this.visible || this.activePointerId !== null) return;
    e.preventDefault();
    this.activePointerId = e.pointerId;
    const rect = this.joystick.getBoundingClientRect();
    this.joyCenterX = rect.left + rect.width / 2;
    this.joyCenterY = rect.top + rect.height / 2;
    this.joystick.setPointerCapture(e.pointerId);
    this.joystick.addEventListener("pointermove", this.onJoyMove);
    this.joystick.addEventListener("pointerup", this.onJoyUp);
    this.joystick.addEventListener("pointercancel", this.onJoyUp);
    this.updateKnob(e.clientX, e.clientY);
  };

  private readonly onJoyMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    this.updateKnob(e.clientX, e.clientY);
  };

  private readonly onJoyUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    this.resetJoystick();
  };

  private readonly onInteract = (e: PointerEvent): void => {
    e.preventDefault();
    this.input.queueTouchInteract();
    this.interactBtn.classList.add("touch-interact--pulse");
    window.setTimeout(() => this.interactBtn.classList.remove("touch-interact--pulse"), 120);
  };

  private updateKnob(clientX: number, clientY: number): void {
    const maxR = (JOYSTICK_SIZE - KNOB_SIZE) / 2;
    let dx = clientX - this.joyCenterX;
    let dy = clientY - this.joyCenterY;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;

    let nx = dx / maxR;
    let ny = dy / maxR;
    const mag = Math.hypot(nx, ny);
    if (mag < DEAD_ZONE) {
      this.input.setTouchMovement(0, 0, false);
      return;
    }
    nx /= mag;
    ny /= mag;
    this.input.setTouchMovement(nx, ny, true);
  }

  private resetJoystick(): void {
    this.activePointerId = null;
    this.knob.style.transform = "translate(0px, 0px)";
    this.input.setTouchMovement(0, 0, false);
    this.joystick.removeEventListener("pointermove", this.onJoyMove);
    this.joystick.removeEventListener("pointerup", this.onJoyUp);
    this.joystick.removeEventListener("pointercancel", this.onJoyUp);
  }

  public destroy(): void {
    window.removeEventListener("resize", this.onResize);
    this.resetJoystick();
    this.root.remove();
  }
}
