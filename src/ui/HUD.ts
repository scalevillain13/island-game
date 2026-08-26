import { Container, Graphics, Sprite, Text, TextStyle, Texture, Ticker } from "pixi.js";
import { AssetLoader } from "../core/AssetLoader";
import { isCompactUi, isTouchMobile } from "../utils/mobileDetect";
import { ResourceType } from "../state/ResourceInventory";
import { cropTexture } from "../utils/helpers";
import { buildTileTextureSet } from "../world/TileTextures";

const HOTBAR_SLOT_COUNT = 8;
const HOTBAR_SLOT_SIZE = 32; // 2x the native 16px inventory_cell.png, for crisp pixel scaling
const HOTBAR_SLOT_GAP = 4;
const HOTBAR_BOTTOM_MARGIN = 10;

const STAMINA_BAR_WIDTH = 110;
const STAMINA_BAR_HEIGHT = 7;
const STAMINA_BAR_GAP_ABOVE_HOTBAR = 10;

/** Digit keys 1..8 select a hotbar slot. Purely a UI/visual selection for now — no inventory exists yet. */
const SLOT_SELECT_KEYS = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8"];

const RESOURCE_PANEL_WIDTH = 280;
const RESOURCE_PANEL_HEIGHT = 46;
const RESOURCE_ICON_BOX = 32;

const TOAST_FADE_MS = 350;
const PANEL_FILL = { color: 0x101418, alpha: 0.82 };
const PANEL_STROKE = { color: 0x3a4048, width: 1, alpha: 0.9 };

/**
 * All screen-fixed UI: FPS counter, stamina bar, hotbar shell, resource
 * counters, the interaction prompt, toast messages, the objective panel,
 * and the camp upgrade panel.
 *
 * Fully decoupled from world/entity internals — callers only ever push
 * data in via plain methods (setStamina, setResourceCounts,
 * setInteractionPrompt, showToast, setObjective, showCampPanel...). HUD
 * never reaches into Player/IslandMap/Camp directly.
 */
export class HUD {
  public readonly view = new Container();
  private readonly fpsText: Text;

  private readonly staminaBarBg: Graphics;
  private readonly staminaBarFill: Graphics;

  private readonly hotbarContainer = new Container();
  private readonly hotbarSlotHighlight: Graphics;
  private selectedSlot = 0;

  // --- Phase 2 additions ---
  private readonly resourcePanel = new Container();
  private readonly resourcePanelBg = new Graphics();
  private readonly resourceTexts: Record<ResourceType, Text>;

  private readonly interactionPrompt: Text;

  private readonly toastText: Text;
  private toastRemainingMs = 0;
  private toastTotalMs = 0;
  private promptPhase = 0;
  private promptBaseY = 0;

  private readonly objectivePanel = new Container();
  private readonly objectiveBg = new Graphics();
  private readonly objectiveTitle: Text;
  private readonly objectiveBody: Text;
  private objectiveWrapWidth = 280;

  private readonly campPanel = new Container();
  private readonly campSubtitleText: Text;
  private readonly campCostWoodText: Text;
  private readonly campCostStoneText: Text;
  private readonly campBuildButtonBg: Graphics;
  private readonly campBuildButtonText: Text;
  private readonly campMaxedText: Text;
  private onCampBuild: (() => void) | null = null;
  private fpsAccumMs = 0;
  private fpsFrameCount = 0;
  private fpsDisplay = 0;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const index = SLOT_SELECT_KEYS.indexOf(e.code);
    if (index !== -1) this.selectSlot(index);
  };

  constructor() {
    const textStyle = new TextStyle({
      fill: 0xffffff,
      fontSize: 12,
      fontFamily: "monospace",
      stroke: { color: 0x000000, width: 3 },
    });

    this.fpsText = new Text({ text: "Кадры/с: --", style: textStyle });
    this.fpsText.x = 6;
    this.fpsText.y = 6;
    this.fpsText.roundPixels = true;
    this.view.addChild(this.fpsText);

    // --- Stamina bar ---
    this.staminaBarBg = new Graphics();
    this.staminaBarBg
      .rect(0, 0, STAMINA_BAR_WIDTH, STAMINA_BAR_HEIGHT)
      .fill({ color: 0x1a1a1a, alpha: 0.7 })
      .stroke({ color: 0x000000, width: 1, alpha: 0.8 });
    this.staminaBarBg.roundPixels = true;
    this.view.addChild(this.staminaBarBg);

    this.staminaBarFill = new Graphics();
    this.staminaBarFill.roundPixels = true;
    this.view.addChild(this.staminaBarFill);
    this.setStamina(1);

    // --- Hotbar ---
    this.view.addChild(this.hotbarContainer);
    const slotTexture = AssetLoader.get("uiInventorySlot");
    for (let i = 0; i < HOTBAR_SLOT_COUNT; i++) {
      const slot = slotTexture ? new Sprite(slotTexture) : new Sprite();
      slot.width = HOTBAR_SLOT_SIZE;
      slot.height = HOTBAR_SLOT_SIZE;
      slot.x = i * (HOTBAR_SLOT_SIZE + HOTBAR_SLOT_GAP);
      slot.roundPixels = true;
      if (!slotTexture) {
        const g = new Graphics();
        g.rect(0, 0, HOTBAR_SLOT_SIZE, HOTBAR_SLOT_SIZE).fill({ color: 0x2a2a2a, alpha: 0.6 });
        g.x = slot.x;
        g.roundPixels = true;
        this.hotbarContainer.addChild(g);
      }
      this.hotbarContainer.addChild(slot);
      // TODO(inventory): attach an item icon Sprite as a child of `slot` here once items exist.
    }

    this.hotbarSlotHighlight = new Graphics();
    this.hotbarSlotHighlight
      .rect(0, 0, HOTBAR_SLOT_SIZE, HOTBAR_SLOT_SIZE)
      .stroke({ color: 0xfff2a8, width: 2, alpha: 0.95 });
    this.hotbarSlotHighlight.roundPixels = true;
    this.hotbarContainer.addChild(this.hotbarSlotHighlight);
    this.selectSlot(0);

    // --- Resource counters (top-right) ---
    this.resourcePanel.addChild(this.resourcePanelBg);
    this.redrawResourcePanelBg();

    const iconTextures = this.buildResourceIconTextures();
    const resourceStyle = new TextStyle({ fill: 0xffffff, fontSize: 18, fontFamily: "monospace", fontWeight: "bold" });
    this.resourceTexts = {
      wood: new Text({ text: "0", style: resourceStyle }),
      stone: new Text({ text: "0", style: resourceStyle }),
      berries: new Text({ text: "0", style: resourceStyle }),
    };
    const types: ResourceType[] = ["wood", "stone", "berries"];
    types.forEach((type, i) => {
      const groupX = 12 + i * 90;
      const icon = new Sprite(iconTextures[type]);
      const tw = Math.max(1, icon.texture.width);
      const th = Math.max(1, icon.texture.height);
      const fit = Math.min(RESOURCE_ICON_BOX / tw, RESOURCE_ICON_BOX / th);
      icon.scale.set(fit);
      icon.x = groupX + Math.round((RESOURCE_ICON_BOX - tw * fit) / 2);
      icon.y = Math.round((RESOURCE_PANEL_HEIGHT - th * fit) / 2);
      icon.roundPixels = true;
      this.resourcePanel.addChild(icon);

      const t = this.resourceTexts[type];
      t.x = groupX + RESOURCE_ICON_BOX + 6;
      t.y = Math.round((RESOURCE_PANEL_HEIGHT - 18) / 2);
      t.roundPixels = true;
      this.resourcePanel.addChild(t);
    });
    this.setResourceCounts({ wood: 0, stone: 0, berries: 0 });
    this.view.addChild(this.resourcePanel);

    // --- Interaction prompt ---
    this.interactionPrompt = new Text({
      text: "",
      style: new TextStyle({
        fill: 0xfff2a8,
        fontSize: 12,
        fontFamily: "monospace",
        fontWeight: "bold",
        stroke: { color: 0x000000, width: 3 },
      }),
    });
    this.interactionPrompt.anchor.set(0.5, 1);
    this.interactionPrompt.roundPixels = true;
    this.interactionPrompt.visible = false;
    this.view.addChild(this.interactionPrompt);

    // --- Toast (center, upper area) ---
    this.toastText = new Text({
      text: "",
      style: new TextStyle({
        fill: 0xffffff,
        fontSize: 14,
        fontFamily: "monospace",
        fontWeight: "bold",
        stroke: { color: 0x000000, width: 4 },
      }),
    });
    this.toastText.anchor.set(0.5, 0);
    this.toastText.alpha = 0;
    this.toastText.roundPixels = true;
    this.view.addChild(this.toastText);

    // --- Objective panel (top-left, below FPS) ---
    this.objectiveTitle = new Text({
      text: "ЦЕЛЬ",
      style: new TextStyle({ fill: 0xfff2a8, fontSize: 11, fontFamily: "monospace", fontWeight: "bold" }),
    });
    this.objectiveTitle.x = 10;
    this.objectiveTitle.y = 8;
    this.objectiveTitle.roundPixels = true;

    this.objectiveBody = new Text({
      text: "",
      style: new TextStyle({
        fill: 0xe8e8e8,
        fontSize: 12,
        fontFamily: "monospace",
        wordWrap: true,
        wordWrapWidth: this.objectiveWrapWidth,
        lineHeight: 16,
      }),
    });
    this.objectiveBody.x = 10;
    this.objectiveBody.y = 26;
    this.objectiveBody.roundPixels = true;

    this.objectivePanel.addChild(this.objectiveBg);
    this.objectivePanel.addChild(this.objectiveTitle);
    this.objectivePanel.addChild(this.objectiveBody);
    this.view.addChild(this.objectivePanel);
    this.objectivePanel.visible = false;

    // --- Camp panel (centered modal) ---
    const built = this.buildCampPanel();
    this.campSubtitleText = built.subtitle;
    this.campCostWoodText = built.costWood;
    this.campCostStoneText = built.costStone;
    this.campBuildButtonBg = built.buildBg;
    this.campBuildButtonText = built.buildText;
    this.campMaxedText = built.maxed;
    this.campPanel.visible = false;
    this.view.addChild(this.campPanel);

    window.addEventListener("keydown", this.onKeyDown);
  }

  private redrawResourcePanelBg(): void {
    this.resourcePanelBg.clear();
    this.resourcePanelBg
      .roundRect(0, 0, RESOURCE_PANEL_WIDTH, RESOURCE_PANEL_HEIGHT, 6)
      .fill(PANEL_FILL)
      .stroke(PANEL_STROKE);
    this.resourcePanelBg.roundPixels = true;
  }

  private buildResourceIconTextures(): Record<ResourceType, Texture> {
    const trees = AssetLoader.get("natureTrees");
    const rocks = AssetLoader.get("natureRocks");
    const plants = AssetLoader.get("naturePlants");
    const tiles = buildTileTextureSet(AssetLoader.get("tileset"), undefined);
    return {
      wood: trees ? cropTexture(trees, 103, 144, 47, 48) : (tiles?.logProp ?? Texture.WHITE),
      stone: rocks ? cropTexture(rocks, 0, 33, 15, 15) : (tiles?.rockProps[1] ?? tiles?.rockProps[0] ?? Texture.WHITE),
      berries: plants ? cropTexture(plants, 3, 18, 27, 30) : (tiles?.bushProps[0] ?? Texture.WHITE),
    };
  }

  private buildCampPanel(): {
    subtitle: Text;
    costWood: Text;
    costStone: Text;
    buildBg: Graphics;
    buildText: Text;
    maxed: Text;
  } {
    const width = 150;
    const height = 108;

    const bg = new Graphics();
    bg.roundRect(0, 0, width, height, 5).fill({ color: 0x0c0f13, alpha: 0.92 }).stroke({ color: 0x5a4a30, width: 2 });
    bg.roundPixels = true;
    this.campPanel.addChild(bg);

    const title = new Text({
      text: "ЛАГЕРЬ",
      style: new TextStyle({ fill: 0xfff2a8, fontSize: 13, fontFamily: "monospace", fontWeight: "bold" }),
    });
    title.anchor.set(0.5, 0);
    title.x = width / 2;
    title.y = 8;
    title.roundPixels = true;
    this.campPanel.addChild(title);

    const subtitle = new Text({ text: "", style: new TextStyle({ fill: 0xcfcfcf, fontSize: 9, fontFamily: "monospace" }) });
    subtitle.anchor.set(0.5, 0);
    subtitle.x = width / 2;
    subtitle.y = 27;
    subtitle.roundPixels = true;
    this.campPanel.addChild(subtitle);

    const costWood = new Text({ text: "", style: new TextStyle({ fill: 0xffffff, fontSize: 10, fontFamily: "monospace" }) });
    costWood.x = 14;
    costWood.y = 48;
    costWood.roundPixels = true;
    this.campPanel.addChild(costWood);

    const costStone = new Text({ text: "", style: new TextStyle({ fill: 0xffffff, fontSize: 10, fontFamily: "monospace" }) });
    costStone.x = 14;
    costStone.y = 62;
    costStone.roundPixels = true;
    this.campPanel.addChild(costStone);

    const buildBg = new Graphics();
    const buttonWidth = 100;
    const buttonHeight = 20;
    buildBg.roundRect(0, 0, buttonWidth, buttonHeight, 3).fill(0x4a7c3f).stroke({ color: 0x274420, width: 1 });
    buildBg.x = (width - buttonWidth) / 2;
    buildBg.y = 80;
    buildBg.roundPixels = true;
    buildBg.eventMode = "static";
    buildBg.cursor = "pointer";
    buildBg.on("pointertap", (e) => {
      e.stopPropagation();
      this.onCampBuild?.();
    });
    this.campPanel.addChild(buildBg);

    const buildText = new Text({
      text: "ПОСТРОИТЬ",
      style: new TextStyle({ fill: 0xffffff, fontSize: 11, fontFamily: "monospace", fontWeight: "bold" }),
    });
    buildText.anchor.set(0.5, 0.5);
    buildText.x = buildBg.x + buttonWidth / 2;
    buildText.y = buildBg.y + buttonHeight / 2;
    buildText.roundPixels = true;
    this.campPanel.addChild(buildText);

    const maxed = new Text({
      text: "Лагерь выжившего\n(улучшен до конца)",
      style: new TextStyle({ fill: 0x8fd48a, fontSize: 9, fontFamily: "monospace", align: "center" }),
    });
    maxed.anchor.set(0.5, 0);
    maxed.x = width / 2;
    maxed.y = 52;
    maxed.roundPixels = true;
    maxed.visible = false;
    this.campPanel.addChild(maxed);

    return { subtitle, costWood, costStone, buildBg, buildText, maxed };
  }

  /** Repositions screen-anchored elements. Call on init + every window resize. */
  public resize(screenWidth: number, screenHeight: number): void {
    const compact = isCompactUi(screenWidth, screenHeight);
    const safeTop = compact ? 6 : 8;
    const safeBottom = compact ? 10 : 12;
    const hotbarWidth = HOTBAR_SLOT_COUNT * HOTBAR_SLOT_SIZE + (HOTBAR_SLOT_COUNT - 1) * HOTBAR_SLOT_GAP;

    this.fpsText.visible = !compact;
    this.hotbarContainer.visible = !compact;

    this.hotbarContainer.x = (screenWidth - hotbarWidth) / 2;
    this.hotbarContainer.y = screenHeight - HOTBAR_SLOT_SIZE - HOTBAR_BOTTOM_MARGIN - safeBottom;

    this.staminaBarBg.x = compact
      ? Math.max(screenWidth * 0.42, (screenWidth - STAMINA_BAR_WIDTH) / 2)
      : (screenWidth - STAMINA_BAR_WIDTH) / 2;
    this.staminaBarBg.y = compact
      ? screenHeight - STAMINA_BAR_HEIGHT - safeBottom
      : this.hotbarContainer.y - STAMINA_BAR_GAP_ABOVE_HOTBAR - STAMINA_BAR_HEIGHT;
    this.staminaBarFill.x = this.staminaBarBg.x;
    this.staminaBarFill.y = this.staminaBarBg.y;

    const resScale = compact
      ? Math.min(0.62, (screenWidth * 0.42) / RESOURCE_PANEL_WIDTH)
      : screenWidth < 1100
        ? 0.86
        : 1;
    this.resourcePanel.scale.set(resScale);
    this.resourcePanel.x = screenWidth - RESOURCE_PANEL_WIDTH * resScale - (compact ? 6 : 10);
    this.resourcePanel.y = safeTop;

    this.interactionPrompt.x = screenWidth / 2;
    this.interactionPrompt.style.fontSize = compact ? 11 : 12;
    this.promptBaseY = this.staminaBarBg.y - (compact ? 8 : 10);
    this.interactionPrompt.y = this.promptBaseY;

    this.toastText.x = screenWidth / 2;
    this.toastText.y = screenHeight * (compact ? 0.18 : 0.22);
    this.toastText.style.fontSize = compact ? 12 : 14;

    const gap = compact ? 8 : 12;
    this.objectiveWrapWidth = compact
      ? Math.max(96, this.resourcePanel.x - gap - 16)
      : Math.min(320, Math.max(180, screenWidth * 0.28));
    this.objectiveTitle.style.fontSize = compact ? 9 : 11;
    this.objectiveBody.style.fontSize = compact ? 11 : 12;
    this.objectiveBody.style.lineHeight = compact ? 14 : 16;
    this.objectiveBody.style.wordWrapWidth = this.objectiveWrapWidth;
    this.layoutObjectivePanel();
    this.objectivePanel.x = compact ? 6 : 8;
    this.objectivePanel.y = compact ? safeTop : safeTop + 20;

    this.fpsText.x = 8;
    this.fpsText.y = safeTop;

    const campScale = compact && screenWidth < 520 ? 0.85 : 1;
    this.campPanel.scale.set(campScale);
    this.campPanel.x = (screenWidth - 150 * campScale) / 2;
    this.campPanel.y = (screenHeight - 108 * campScale) / 2;
  }

  /** Called every frame by Game's tick with the current FPS, and advances toast fade timing. */
  public update(ticker: Ticker): void {
    this.fpsAccumMs += ticker.deltaMS;
    this.fpsFrameCount += 1;
    if (this.fpsAccumMs >= 500) {
      this.fpsDisplay = Math.round((this.fpsFrameCount * 1000) / this.fpsAccumMs);
      this.fpsAccumMs = 0;
      this.fpsFrameCount = 0;
    }
    this.fpsText.text = `Кадры/с: ${this.fpsDisplay || Math.round(ticker.FPS)}`;
    this.updateToast(ticker.deltaMS);
    this.updatePrompt(ticker.deltaMS);
  }

  /** Pushes the player's current stamina (0..1) into the bar. Never reads Player directly. */
  public setStamina(ratio: number): void {
    const clamped = Math.max(0, Math.min(1, ratio));
    const width = STAMINA_BAR_WIDTH * clamped;
    const color = clamped < 0.2 ? 0xe05a4d : clamped < 0.5 ? 0xe0c23d : 0x7bd45c;

    this.staminaBarFill.clear();
    if (width > 0) {
      this.staminaBarFill.rect(0, 0, width, STAMINA_BAR_HEIGHT).fill(color);
    }
  }

  /** Index (0-based) of the currently-highlighted hotbar slot. No inventory system reads this yet. */
  public getSelectedSlot(): number {
    return this.selectedSlot;
  }

  private selectSlot(index: number): void {
    this.selectedSlot = index;
    this.hotbarSlotHighlight.x = index * (HOTBAR_SLOT_SIZE + HOTBAR_SLOT_GAP);
  }

  // --- Phase 2: resources ---

  /** Refreshes the top-right resource counter panel. Cheap enough to call on every ResourceInventory change. */
  public setResourceCounts(counts: Record<ResourceType, number>): void {
    for (const type of ["wood", "stone", "berries"] as ResourceType[]) {
      this.resourceTexts[type].text = String(counts[type]);
    }
  }

  // --- Phase 2: interaction prompt ---

  /** Shows/updates/hides the "[E] <label>" prompt above the hotbar. Pass null to hide it. */
  public setInteractionPrompt(label: string | null): void {
    if (label === null) {
      this.interactionPrompt.visible = false;
      return;
    }
    this.interactionPrompt.text = isTouchMobile() ? label : `[E] ${label}`;
    this.interactionPrompt.visible = true;
  }

  // --- Phase 2: toast messages ---

  /** Shows a temporary centered message (e.g. "CAMP UPGRADED", "Something is watching you."). */
  public showToast(text: string, durationMs: number): void {
    this.toastText.text = text;
    this.toastTotalMs = durationMs;
    this.toastRemainingMs = durationMs;
  }

  private updateToast(deltaMS: number): void {
    if (this.toastRemainingMs <= 0) {
      this.toastText.alpha = 0;
      return;
    }
    this.toastRemainingMs -= deltaMS;
    const elapsed = this.toastTotalMs - this.toastRemainingMs;
    const remaining = this.toastRemainingMs;

    if (elapsed < TOAST_FADE_MS) {
      this.toastText.alpha = elapsed / TOAST_FADE_MS;
    } else if (remaining < TOAST_FADE_MS) {
      this.toastText.alpha = Math.max(0, remaining / TOAST_FADE_MS);
    } else {
      this.toastText.alpha = 1;
    }
  }

  // --- Phase 2: objective panel ---

  /** Sets (and shows) the current exploration objective, or hides the panel if null. */
  public setObjective(text: string | null): void {
    if (text === null) {
      this.objectivePanel.visible = false;
      return;
    }
    this.objectiveBody.text = text;
    this.layoutObjectivePanel();
    this.objectivePanel.visible = true;
  }

  private layoutObjectivePanel(): void {
    const compact = isCompactUi();
    const padX = compact ? 8 : 12;
    const padY = compact ? 7 : 10;
    this.objectiveTitle.x = padX;
    this.objectiveTitle.y = compact ? 5 : 8;
    this.objectiveBody.x = padX;
    this.objectiveBody.y = compact ? 18 : 26;
    const minWidth = compact ? 96 : 200;
    const inner = Math.max(this.objectiveTitle.width, this.objectiveBody.width);
    const width = Math.ceil(Math.min(this.objectiveWrapWidth + padX * 2, Math.max(minWidth, inner + padX * 2)));
    const bodyHeight = Math.max(this.objectiveBody.height, 14);
    const height = Math.ceil(this.objectiveBody.y + bodyHeight + padY);
    this.objectiveBg.clear();
    this.objectiveBg.roundRect(0, 0, width, height, 6).fill(PANEL_FILL).stroke(PANEL_STROKE);
    this.objectiveBg.roundPixels = true;
  }

  private updatePrompt(deltaMS: number): void {
    if (!this.interactionPrompt.visible) return;
    this.promptPhase += deltaMS * 0.004;
    this.interactionPrompt.y = this.promptBaseY + Math.sin(this.promptPhase) * 1.5;
  }

  // --- Phase 2: camp panel ---

  public isCampPanelOpen(): boolean {
    return this.campPanel.visible;
  }

  /**
   * Opens (or refreshes, if already open) the camp panel. `onBuild` fires
   * when the BUILD button is clicked — Game.ts decides whether the cost
   * can actually be paid and what happens next; this method only renders.
   */
  public showCampPanel(
    level: 1 | 2,
    current: { wood: number; stone: number },
    cost: { wood: number; stone: number },
    onBuild: () => void,
  ): void {
    this.onCampBuild = onBuild;
    this.campSubtitleText.text = level === 1 ? "Заброшенный лагерь" : "Лагерь выжившего";

    const maxed = level >= 2;
    this.campMaxedText.visible = maxed;
    this.campCostWoodText.visible = !maxed;
    this.campCostStoneText.visible = !maxed;
    this.campBuildButtonBg.visible = !maxed;
    this.campBuildButtonText.visible = !maxed;

    if (!maxed) {
      const woodOk = current.wood >= cost.wood;
      const stoneOk = current.stone >= cost.stone;
      this.campCostWoodText.text = `Дерево: ${current.wood} / ${cost.wood}`;
      this.campCostWoodText.style.fill = woodOk ? 0x8fd48a : 0xe0857a;
      this.campCostStoneText.text = `Камень: ${current.stone} / ${cost.stone}`;
      this.campCostStoneText.style.fill = stoneOk ? 0x8fd48a : 0xe0857a;
    }

    this.campPanel.visible = true;
  }

  public hideCampPanel(): void {
    this.campPanel.visible = false;
    this.onCampBuild = null;
  }

  /** Removes the hotbar's own keydown listener. Call when tearing down the game. */
  public destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
  }
}
