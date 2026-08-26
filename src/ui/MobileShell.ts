import { isMobileLandscape, isTouchMobile } from "../utils/mobileDetect";

/**
 * Safari / mobile browser chrome minimisation: scroll trick, optional
 * fullscreen (Android), visualViewport resize forwarding.
 */
export class MobileShell {
  private readonly onViewportChange: () => void;
  private chromeHidden = false;

  constructor(_mountEl: HTMLElement, onResize: () => void) {
    this.onViewportChange = onResize;

    if (!isTouchMobile()) return;

    document.body.classList.add("is-touch-device");

    window.visualViewport?.addEventListener("resize", this.handleViewport);
    window.visualViewport?.addEventListener("scroll", this.handleViewport);
    window.addEventListener("orientationchange", this.onOrientation);
    window.addEventListener("resize", this.onOrientation);

    const unlock = (): void => {
      this.tryExpandChrome();
      this.tryFullscreen();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("touchend", unlock);
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("touchend", unlock, { passive: true });

    this.syncOrientationClasses();
  }

  private readonly onOrientation = (): void => {
    window.setTimeout(() => {
      this.syncOrientationClasses();
      this.tryExpandChrome();
      this.handleViewport();
    }, 120);
  };

  private readonly handleViewport = (): void => {
    this.onViewportChange();
  };

  private syncOrientationClasses(): void {
    document.body.classList.toggle("mobile-touch", isTouchMobile());
    document.body.classList.toggle("mobile-landscape", isMobileLandscape());
    document.body.classList.toggle("mobile-portrait", isTouchMobile() && !isMobileLandscape());
  }

  /** iOS Safari: nudge scroll to collapse the address bar in landscape. */
  private tryExpandChrome(): void {
    if (!isMobileLandscape() || this.chromeHidden) return;
    this.chromeHidden = true;
    window.scrollTo(0, 1);
    window.requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      this.handleViewport();
    });
  }

  private tryFullscreen(): void {
    if (!isMobileLandscape()) return;
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      requestFullscreen?: () => Promise<void>;
    };
    const req = root.requestFullscreen ?? root.webkitRequestFullscreen;
    if (!req) return;
    try {
      const result = req.call(root);
      if (result && typeof (result as Promise<void>).catch === "function") {
        void (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* iOS Safari blocks page fullscreen outside standalone PWA. */
    }
  }

  public destroy(): void {
    window.visualViewport?.removeEventListener("resize", this.handleViewport);
    window.visualViewport?.removeEventListener("scroll", this.handleViewport);
    window.removeEventListener("orientationchange", this.onOrientation);
    window.removeEventListener("resize", this.onOrientation);
    document.body.classList.remove("is-touch-device", "mobile-touch", "mobile-landscape", "mobile-portrait");
  }
}
