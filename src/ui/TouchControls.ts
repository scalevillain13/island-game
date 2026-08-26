import { InputManager } from "../core/InputManager";

const JOYSTICK_SIZE = 128;
const KNOB_SIZE = 52;
const DEAD_ZONE = 0.12;
const TAP_SLOP_PX = 14;

function isTouchDevice(): boolean {
  return window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
}

function isLandscape(): boolean {
  return window.innerWidth > window.innerHeight;
}

/**
 * Mobile-only landscape controls: styled joystick + tap-anywhere to interact (E).
 * Hidden entirely on desktop (fine pointer, no touch).
 */
export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly tapZone: HTMLDivElement;
  private readonly joystick: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private readonly rotatePrompt: HTMLDivElement | null;
  private readonly input: InputManager;

  private activeJoyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private touchUiActive = false;
  private tapPointerId: number | null = null;
  private tapStartX = 0;
  private tapStartY = 0;
  private orientationLocked = false;

  constructor(mountEl: HTMLElement, input: InputManager) {
    this.input = input;
    this.rotatePrompt = document.getElementById("rotate-prompt") as HTMLDivElement | null;

    this.root = document.createElement("div");
    this.root.id = "touch-controls";
    this.root.innerHTML = `
      <div class="touch-tap-zone" aria-hidden="true"></div>
      <div class="touch-joy" aria-hidden="true">
        <div class="touch-joy-ring"></div>
        <div class="touch-knob"></div>
      </div>
    `;
    mountEl.appendChild(this.root);

    this.tapZone = this.root.querySelector(".touch-tap-zone") as HTMLDivElement;
    this.joystick = this.root.querySelector(".touch-joy") as HTMLDivElement;
    this.knob = this.root.querySelector(".touch-knob") as HTMLDivElement;

    this.joystick.addEventListener("pointerdown", this.onJoyDown);
    this.tapZone.addEventListener("pointerdown", this.onTapDown);
    this.tapZone.addEventListener("pointerup", this.onTapUp);
    this.tapZone.addEventListener("pointercancel", this.onTapUp);

    window.matchMedia("(pointer: coarse)").addEventListener("change", () => this.syncLayout());
    window.matchMedia("(orientation: landscape)").addEventListener("change", () => this.syncLayout());
    window.addEventListener("resize", this.syncLayout);
    window.addEventListener("orientationchange", this.syncLayout);

    this.syncLayout();
  }

  private readonly syncLayout = (): void => {
    const touch = isTouchDevice();
    const landscape = isLandscape();
    this.touchUiActive = touch && landscape;

    this.root.classList.toggle("touch-controls--active", this.touchUiActive);
    document.body.classList.toggle("mobile-touch", touch);
    document.body.classList.toggle("mobile-landscape", touch && landscape);
    document.body.classList.toggle("mobile-portrait", touch && !landscape);

    if (this.rotatePrompt) {
      this.rotatePrompt.hidden = !touch || landscape;
    }

    if (!this.touchUiActive) {
      this.resetJoystick();
    }
  };

  private tryLockLandscape(): void {
    if (this.orientationLocked || !isTouchDevice()) return;
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (!orientation?.lock) return;
    orientation
      .lock("landscape")
      .then(() => {
        this.orientationLocked = true;
      })
      .catch(() => {
        /* iOS Safari often blocks until installed as PWA — overlay still guides the user. */
      });
  }

  private readonly onJoyDown = (e: PointerEvent): void => {
    if (!this.touchUiActive || this.activeJoyPointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();
    this.tryLockLandscape();
    this.activeJoyPointerId = e.pointerId;
    const rect = this.joystick.getBoundingClientRect();
    this.joyCenterX = rect.left + rect.width / 2;
    this.joyCenterY = rect.top + rect.height / 2;
    this.joystick.setPointerCapture(e.pointerId);
    this.joystick.classList.add("touch-joy--active");
    this.joystick.addEventListener("pointermove", this.onJoyMove);
    this.joystick.addEventListener("pointerup", this.onJoyUp);
    this.joystick.addEventListener("pointercancel", this.onJoyUp);
    this.updateKnob(e.clientX, e.clientY);
  };

  private readonly onJoyMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activeJoyPointerId) return;
    e.preventDefault();
    this.updateKnob(e.clientX, e.clientY);
  };

  private readonly onJoyUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activeJoyPointerId) return;
    this.resetJoystick();
  };

  private readonly onTapDown = (e: PointerEvent): void => {
    if (!this.touchUiActive || e.pointerType === "mouse") return;
    this.tryLockLandscape();
    this.tapPointerId = e.pointerId;
    this.tapStartX = e.clientX;
    this.tapStartY = e.clientY;
  };

  private readonly onTapUp = (e: PointerEvent): void => {
    if (!this.touchUiActive || e.pointerId !== this.tapPointerId) return;
    this.tapPointerId = null;
    const dx = e.clientX - this.tapStartX;
    const dy = e.clientY - this.tapStartY;
    if (dx * dx + dy * dy > TAP_SLOP_PX * TAP_SLOP_PX) return;
    this.input.queueTouchInteract();
    this.root.classList.add("touch-tap-flash");
    window.setTimeout(() => this.root.classList.remove("touch-tap-flash"), 90);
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
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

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
    this.activeJoyPointerId = null;
    this.knob.style.transform = "translate(-50%, -50%)";
    this.input.setTouchMovement(0, 0, false);
    this.joystick.classList.remove("touch-joy--active");
    this.joystick.removeEventListener("pointermove", this.onJoyMove);
    this.joystick.removeEventListener("pointerup", this.onJoyUp);
    this.joystick.removeEventListener("pointercancel", this.onJoyUp);
  }

  public destroy(): void {
    window.removeEventListener("resize", this.syncLayout);
    window.removeEventListener("orientationchange", this.syncLayout);
    this.resetJoystick();
    this.root.remove();
    document.body.classList.remove("mobile-touch", "mobile-landscape", "mobile-portrait");
  }
}
