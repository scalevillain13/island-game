import { Container, Graphics, Sprite, Text, TextStyle, Texture } from "pixi.js";
import { InputManager } from "../core/InputManager";
import { INTERACT_KEY } from "../config/constants";
import { clamp } from "../utils/helpers";
import { interactHint, isCompactUi } from "../utils/mobileDetect";
import { StoryArt } from "./StoryArt";

export type LineVoice = "thought" | "radio" | "hero" | "title";

type Cue =
  | { type: "fade"; alpha: number; ms: number }
  | { type: "wait"; ms: number }
  | { type: "line"; voice: LineVoice; text: string; ms: number }
  | { type: "title"; text: string; ms: number }
  | { type: "clear" }
  | { type: "inspectBackpack" }
  | { type: "inspectPhoto"; flipped: boolean }
  | { type: "hud"; visible: boolean }
  | { type: "run"; fn: () => void };

export function thought(text: string, ms = 2600): Cue {
  return { type: "line", voice: "thought", text, ms };
}
export function radioLine(text: string, ms = 2400): Cue {
  return { type: "line", voice: "radio", text, ms };
}
export function heroLine(text: string, ms = 2200): Cue {
  return { type: "line", voice: "hero", text, ms };
}
export function titleCard(text: string, ms = 2400): Cue {
  return { type: "title", text, ms };
}

const FONT = "Tahoma, Segoe UI, sans-serif";

/**
 * Minimal story UI: fade, titles, thoughts vs radio, and small inspect panels.
 * Not a visual novel — lines sit over the game and can be skipped with E/Space.
 */
export class StoryOverlay {
  public readonly view = new Container();

  private readonly fade = new Graphics();
  private fadeAlpha = 0;
  private fadeTarget = 0;
  private fadeMs = 1;

  private readonly title: Text;
  private readonly line: Text;
  private readonly skipHint: Text;
  private readonly inspectRoot = new Container();
  private readonly inspectBg = new Graphics();

  private cues: Cue[] = [];
  private cueElapsed = 0;
  private waitingInspect = false;
  private resolvePlay: (() => void) | null = null;
  private onHudVisible: ((visible: boolean) => void) | null = null;
  private screenW = 480;
  private screenH = 270;

  constructor() {
    this.view.eventMode = "none";

    this.title = new Text({
      text: "",
      style: new TextStyle({
        fill: 0xf4eee0,
        fontSize: 28,
        fontFamily: FONT,
        fontWeight: "bold",
        letterSpacing: 4,
        stroke: { color: 0x000000, width: 4 },
      }),
    });
    this.title.anchor.set(0.5);
    this.title.visible = false;

    this.line = new Text({
      text: "",
      style: this.lineStyle("thought"),
    });
    this.line.anchor.set(0.5, 1);
    this.line.visible = false;

    this.skipHint = new Text({
      text: interactHint("дальше"),
      style: new TextStyle({
        fill: 0x9aa0a6,
        fontSize: 11,
        fontFamily: FONT,
      }),
    });
    this.skipHint.anchor.set(0.5, 1);
    this.skipHint.alpha = 0.7;
    this.skipHint.visible = false;

    this.inspectRoot.addChild(this.inspectBg);
    this.inspectRoot.visible = false;

    this.view.addChild(this.fade);
    this.view.addChild(this.title);
    this.view.addChild(this.line);
    this.view.addChild(this.inspectRoot);
    this.view.addChild(this.skipHint);
  }

  public setHudHook(hook: (visible: boolean) => void): void {
    this.onHudVisible = hook;
  }

  public get busy(): boolean {
    return this.cues.length > 0 || this.waitingInspect;
  }

  public get currentFade(): number {
    return this.fadeAlpha;
  }

  public resize(width: number, height: number): void {
    this.screenW = Math.max(width, 8);
    this.screenH = Math.max(height, 8);
    const compact = isCompactUi(width, height);
    this.fade.clear();
    this.fade.rect(0, 0, this.screenW + 4, this.screenH + 4).fill(0x000000);
    this.fade.alpha = this.fadeAlpha;
    this.title.x = width / 2;
    this.title.y = height * (compact ? 0.38 : 0.42);
    this.title.style.fontSize = compact ? 22 : 28;
    this.title.style.letterSpacing = compact ? 2 : 4;
    const wrap = Math.max(160, Math.min(compact ? 420 : 520, width - (compact ? 36 : 80)));
    this.line.x = width / 2;
    this.line.y = height - (compact ? 64 : 108);
    this.line.style.wordWrapWidth = wrap;
    this.skipHint.x = width / 2;
    this.skipHint.y = height - (compact ? 44 : 86);
    this.skipHint.style.fontSize = compact ? 10 : 11;
    const inspectW = 280;
    const inspectH = 168;
    const inspectScale = compact ? Math.min(1, (width - 24) / inspectW, (height - 24) / inspectH) : 1;
    this.inspectRoot.scale.set(inspectScale);
    this.inspectRoot.x = (width - inspectW * inspectScale) / 2;
    this.inspectRoot.y = (height - inspectH * inspectScale) / 2;
    this.skipHint.text = compact ? "Нажми на экран" : interactHint("дальше");
  }

  public play(cues: Cue[]): Promise<void> {
    if (this.resolvePlay) {
      const prev = this.resolvePlay;
      this.resolvePlay = null;
      prev();
    }
    return new Promise((resolve) => {
      this.resolvePlay = resolve;
      this.cues = cues.slice();
      this.cueElapsed = 0;
      this.waitingInspect = false;
      this.beginCue();
    });
  }

  public fadeTo(alpha: number, ms = 700): Promise<void> {
    return this.play([{ type: "fade", alpha, ms }]);
  }

  public setFade(alpha: number, ms: number): void {
    this.fadeTarget = alpha;
    this.fadeMs = Math.max(ms, 1);
    if (ms <= 40) {
      this.fadeAlpha = alpha;
      this.fade.alpha = alpha;
    }
  }

  public update(deltaMS: number, input: InputManager): void {
    this.stepFade(deltaMS);

    if (!this.busy) {
      this.skipHint.visible = false;
      if (this.resolvePlay) {
        const done = this.resolvePlay;
        this.resolvePlay = null;
        done();
      }
      return;
    }

    const skip =
      input.consumeJustPressed(INTERACT_KEY) ||
      input.consumeJustPressed("Space") ||
      input.consumeTouchInteract();

    if (this.waitingInspect) {
      if (skip) this.closeInspect();
      return;
    }

    const cue = this.cues[0];
    if (!cue) return;

    this.cueElapsed += deltaMS;
    if (cue.type === "line") this.line.alpha = clamp(this.cueElapsed / 220, 0, 1);
    if (cue.type === "title") this.title.alpha = clamp(this.cueElapsed / 280, 0, 1);
    this.skipHint.visible = cue.type === "line" || cue.type === "title";

    const duration = cueDuration(cue);
    if (skip && (cue.type === "line" || cue.type === "title")) {
      this.advance();
      return;
    }
    if (this.cueElapsed >= duration) this.advance();
  }

  private stepFade(deltaMS: number): void {
    if (Math.abs(this.fadeAlpha - this.fadeTarget) < 0.004) {
      this.fadeAlpha = this.fadeTarget;
      this.fade.alpha = this.fadeAlpha;
      return;
    }
    const speed = Math.max(this.fadeMs, 1);
    const t = clamp(deltaMS / speed, 0, 1);
    this.fadeAlpha += (this.fadeTarget - this.fadeAlpha) * Math.max(t, 0.08);
    this.fade.alpha = this.fadeAlpha;
  }

  private beginCue(): void {
    const cue = this.cues[0];
    if (!cue) return;
    this.cueElapsed = 0;

    if (cue.type === "fade") {
      this.fadeTarget = cue.alpha;
      this.fadeMs = Math.max(cue.ms, 1);
      return;
    }
    if (cue.type === "wait") return;
    if (cue.type === "clear") {
      this.title.visible = false;
      this.line.visible = false;
      this.advance();
      return;
    }
    if (cue.type === "hud") {
      this.onHudVisible?.(cue.visible);
      this.advance();
      return;
    }
    if (cue.type === "run") {
      cue.fn();
      this.advance();
      return;
    }
    if (cue.type === "line") {
      this.title.visible = false;
      this.line.visible = true;
      this.line.style = this.lineStyle(cue.voice);
      this.line.text = cue.text;
      this.line.alpha = 0;
      return;
    }
    if (cue.type === "title") {
      this.line.visible = false;
      this.title.visible = true;
      this.title.text = cue.text;
      this.title.alpha = 0;
      return;
    }
    if (cue.type === "inspectBackpack") {
      this.openBackpack();
      return;
    }
    if (cue.type === "inspectPhoto") {
      this.openPhoto(cue.flipped);
      return;
    }
  }

  private advance(): void {
    this.cues.shift();
    this.beginCue();
  }

  private lineStyle(voice: LineVoice): TextStyle {
    const compact = isCompactUi(this.screenW, this.screenH);
    const wrap = Math.max(160, Math.min(compact ? 420 : 520, this.screenW - (compact ? 36 : 80)));
    const size = compact ? 14 : 16;
    if (voice === "radio") {
      return new TextStyle({
        fill: 0x8fd48a,
        fontSize: size,
        fontFamily: FONT,
        fontStyle: "italic",
        stroke: { color: 0x000000, width: 3 },
        wordWrap: true,
        wordWrapWidth: wrap,
        align: "center",
      });
    }
    if (voice === "hero") {
      return new TextStyle({
        fill: 0xf4eee0,
        fontSize: size,
        fontFamily: FONT,
        stroke: { color: 0x000000, width: 3 },
        wordWrap: true,
        wordWrapWidth: wrap,
        align: "center",
      });
    }
    return new TextStyle({
      fill: 0xd8d2c4,
      fontSize: compact ? 13 : 15,
      fontFamily: FONT,
      fontStyle: "italic",
      stroke: { color: 0x000000, width: 3 },
      wordWrap: true,
      wordWrapWidth: wrap,
      align: "center",
    });
  }

  private openBackpack(): void {
    this.waitingInspect = true;
    this.inspectRoot.visible = true;
    this.skipHint.visible = true;
    this.inspectBg.clear();
    this.inspectBg.roundRect(0, 0, 280, 168, 6).fill({ color: 0x101418, alpha: 0.92 }).stroke({ color: 0x5a4a30, width: 2 });
    this.inspectRoot.removeChildren();
    this.inspectRoot.addChild(this.inspectBg);

    const title = new Text({
      text: "РЮКЗАК",
      style: new TextStyle({ fill: 0xfff2a8, fontSize: 13, fontFamily: FONT, fontWeight: "bold" }),
    });
    title.x = 14;
    title.y = 10;
    this.inspectRoot.addChild(title);

    const items = ["фонарик", "пустая бутылка", "странный ключ", "старая фотография"];
    items.forEach((name, i) => {
      const row = new Text({
        text: `• ${name}`,
        style: new TextStyle({ fill: 0xe8e8e8, fontSize: 13, fontFamily: FONT }),
      });
      row.x = 18;
      row.y = 38 + i * 22;
      this.inspectRoot.addChild(row);
    });

    const hint = new Text({
      text: interactHint("взять фотографию"),
      style: new TextStyle({ fill: 0x9aa0a6, fontSize: 11, fontFamily: FONT }),
    });
    hint.x = 14;
    hint.y = 144;
    this.inspectRoot.addChild(hint);
  }

  private openPhoto(flipped: boolean): void {
    this.waitingInspect = true;
    this.inspectRoot.visible = true;
    this.skipHint.visible = true;
    this.skipHint.text = interactHint("закрыть");
    this.inspectRoot.removeChildren();
    this.inspectBg.clear();
    this.inspectBg.roundRect(0, 0, 280, 168, 6).fill({ color: 0x101418, alpha: 0.92 }).stroke({ color: 0x5a4a30, width: 2 });
    this.inspectRoot.addChild(this.inspectBg);

    const tex: Texture = StoryArt.photo(flipped);
    const photo = new Sprite(tex);
    const maxW = 248;
    const maxH = 104;
    const scale = Math.min(maxW / Math.max(tex.width, 1), maxH / Math.max(tex.height, 1));
    photo.scale.set(scale);
    photo.roundPixels = true;
    photo.x = (280 - photo.width) / 2;
    photo.y = 22;
    this.inspectRoot.addChild(photo);

    const caption = new Text({
      text: flipped ? "На обороте царапина." : "Трое у лагеря.",
      style: new TextStyle({ fill: 0xd8d2c4, fontSize: 12, fontFamily: FONT, fontStyle: "italic" }),
    });
    caption.anchor.set(0.5, 0);
    caption.x = 140;
    caption.y = 138;
    this.inspectRoot.addChild(caption);
  }

  private closeInspect(): void {
    this.waitingInspect = false;
    this.inspectRoot.visible = false;
    this.inspectRoot.removeChildren();
    this.inspectRoot.addChild(this.inspectBg);
    this.advance();
  }
}

function cueDuration(cue: Cue): number {
  if (cue.type === "fade" || cue.type === "wait" || cue.type === "line" || cue.type === "title") return cue.ms;
  return 0;
}

export type { Cue };
