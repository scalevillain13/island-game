/** True on phones/tablets (touch-primary), not desktop with a mouse. */
export function isTouchMobile(): boolean {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  const touchPoints = navigator.maxTouchPoints > 0;
  return touchPoints && (coarse || noHover);
}

/** Landscape — uses Screen Orientation API with dimension fallback (Safari). */
export function isLandscape(): boolean {
  const type = screen.orientation?.type;
  if (type) return type.startsWith("landscape");

  const legacy = (window as Window & { orientation?: number }).orientation;
  if (typeof legacy === "number") {
    return legacy === 90 || legacy === -90;
  }

  return window.innerWidth > window.innerHeight;
}

export function isMobileLandscape(): boolean {
  return isTouchMobile() && isLandscape();
}

export function isMobilePortrait(): boolean {
  return isTouchMobile() && !isLandscape();
}

export function interactHint(action = "дальше"): string {
  return isTouchMobile() ? `Нажми на экран — ${action}` : `E — ${action}`;
}

/** Short landscape phones (iPhone 12/16) and any touch device. */
export function isCompactUi(screenWidth = window.innerWidth, screenHeight = window.innerHeight): boolean {
  if (isTouchMobile()) return true;
  return Math.min(screenWidth, screenHeight) <= 500 || screenWidth < 820;
}
