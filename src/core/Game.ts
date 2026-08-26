import { Application, Container, Graphics } from "pixi.js";
import { IslandMap, WorldView } from "../world/IslandMap";
import {
  CAMP_UPGRADE_COST_STONE,
  CAMP_UPGRADE_COST_WOOD,
  resolveRenderScale,
  TILE_SIZE,
} from "../config/constants";
import { AssetLoader } from "./AssetLoader";
import { InputManager } from "./InputManager";
import { CollisionGrid } from "../world/CollisionGrid";
import { Camera } from "../world/Camera";
import { ResourceManager } from "../world/ResourceManager";
import { Player } from "../entities/Player";
import { Camp } from "../entities/Camp";
import { HUD } from "../ui/HUD";
import { TouchControls } from "../ui/TouchControls";
import { MobileShell } from "../ui/MobileShell";
import { isMobilePortrait, isTouchMobile } from "../utils/mobileDetect";
import { InteractionManager } from "../systems/InteractionManager";
import { ResourceInventory } from "../state/ResourceInventory";
import { buildIslandPack } from "../world/IslandPack";
import { buildNaturePack } from "../world/NaturePack";
import { Butterflies } from "../world/Butterflies";
import { AmbientAudio } from "../audio/AmbientAudio";
import { smoothFactor } from "../utils/helpers";
import { StoryOverlay } from "../story/StoryOverlay";
import { Phase1Director } from "../story/Phase1Director";
import { loadPhase1Save } from "../story/phase1Flags";

const EVENING_FADE_STRENGTH = 0.05;

/** Extra world pixels around the camera when streaming ground chunks. */
const CHUNK_VIEW_MARGIN = 64;
/** Extra pixels when hiding off-screen trees/props. */
const CULL_PAD = 96;
const CULL_INTERVAL_MS = 80;
const SORT_INTERVAL_MS = 50;

/**
 * Owns the PIXI.Application, the world/camera/entities, and the main loop.
 * This is the top-level composition point — it wires subsystems together
 * but keeps their internals (map generation, input handling, etc) fully
 * encapsulated in their own classes.
 */
export class Game {
  private app!: Application;

  /** Scaled up so 16px tiles render crisply as chunky pixel art. */
  private sceneScale = new Container();
  /** Panned/positioned by Camera; holds everything that scrolls with the world. */
  private worldContainer = new Container();

  /**
   * Static props (trees, decorations) — zIndex set once at spawn, no per-frame sort.
   */
  private staticEntityLayer = new Container();
  /**
   * Moving entities + story props — re-sorted by feet Y each frame.
   */
  private dynamicEntityLayer = new Container();

  /** Full-screen dark overlay for the "evening" story transition. Added directly to the stage so it ignores camera/world scroll. */
  private eveningOverlay = new Graphics();
  private eveningDarknessTarget = 0;
  /** Soft late-day wash over the world only — HUD sits above this. */
  private sunsetOverlay = new Graphics();

  private islandMap!: IslandMap;
  private collisionGrid!: CollisionGrid;
  private input!: InputManager;
  private player!: Player;
  private camera!: Camera;
  private hud!: HUD;

  private resourceInventory = new ResourceInventory();
  private resourceManager!: ResourceManager;
  private interaction = new InteractionManager();
  private camp!: Camp;
  private butterflies: Butterflies | null = null;
  private audio = new AmbientAudio();

  private campPanelOpen = false;
  private storyOverlay = new StoryOverlay();
  private phase1!: Phase1Director;
  private touchControls: TouchControls | null = null;
  private mobileShell: MobileShell | null = null;
  private renderScale = 3;
  private cullAccumMs = 0;
  private sortAccumMs = 0;
  private bootDismissed = false;
  private uncapped = false;
  private uncapChannel: MessageChannel | null = null;

  public async init(mountEl: HTMLElement): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: mountEl,
      background: 0x000000,
      antialias: false,
      roundPixels: false,
      // Avoid 2× Retina fill-rate — main cause of 30↔60 FPS swings on laptops.
      resolution: 1,
      autoDensity: false,
    });
    this.app.ticker.stop();
    this.app.canvas.style.background = "#000";
    this.app.canvas.style.visibility = "hidden";
    mountEl.appendChild(this.app.canvas);

    this.coverStoryFade();
    this.app.stage.addChild(this.storyOverlay.view);
    this.app.renderer.on("resize", this.coverStoryFade);

    this.renderScale = resolveRenderScale(window.innerWidth, window.innerHeight);

    // Right-click has no in-game function yet, so suppress the browser's
    // native context menu ("Save image as...", "Inspect", etc) over the
    // canvas rather than leaving it to pop up over the game.
    this.app.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // No FPS cap — 0 means Pixi will not throttle. Desktop also bypasses vsync.
    this.app.ticker.maxFPS = 0;
    this.app.ticker.minFPS = 0;

    await AssetLoader.loadAll();

    const islandPack = buildIslandPack(AssetLoader.get("islandPack"));
    const naturePack = buildNaturePack(
      AssetLoader.get("natureTrees"),
      AssetLoader.get("natureRocks"),
      AssetLoader.get("naturePlants"),
      AssetLoader.get("natureStumps"),
    );

    this.sceneScale.scale.set(this.renderScale);
    this.app.stage.addChild(this.sceneScale);
    this.sceneScale.addChild(this.worldContainer);

    this.islandMap = new IslandMap(this.app.renderer, islandPack, naturePack);
    this.worldContainer.addChild(this.islandMap.groundLayer);

    this.collisionGrid = new CollisionGrid(this.islandMap);
    this.input = new InputManager();
    this.mobileShell = new MobileShell(mountEl, this.handleResize);
    this.touchControls = new TouchControls(mountEl, this.input);

    this.staticEntityLayer.sortableChildren = true;
    this.dynamicEntityLayer.sortableChildren = true;
    this.worldContainer.addChild(this.staticEntityLayer);
    this.worldContainer.addChild(this.dynamicEntityLayer);
    for (const decoration of this.islandMap.decorations) {
      this.staticEntityLayer.addChild(decoration);
    }

    // --- Camp + player spawn placement ---
    // The camp sits near the island's center; the player spawns a few
    // tiles away from it so they start near "home" without standing on it.
    const centerTileX = Math.floor(this.islandMap.widthTiles / 2);
    const centerTileY = Math.floor(this.islandMap.heightTiles / 2);
    const campTile = this.findNearestWalkableTile(centerTileX, centerTileY) ?? { tileX: centerTileX, tileY: centerTileY };
    const campWorld = this.islandMap.tileToWorld(campTile.tileX, campTile.tileY);
    const campWorldX = campWorld.worldX + TILE_SIZE / 2;
    const campWorldY = campWorld.worldY + TILE_SIZE;

    this.camp = new Camp(campWorldX, campWorldY, () => this.onCampInteract(), islandPack);
    this.camp.resetToLevel1();
    this.dynamicEntityLayer.addChild(this.camp.view);
    this.interaction.register(this.camp);

    // Place trees before the player so spawn search sees their collision.
    this.resourceManager = new ResourceManager(
      this.islandMap,
      this.resourceInventory,
      { x: campWorldX, y: campWorldY },
      this.app.renderer,
      naturePack,
      this.collisionGrid,
      { mobile: isTouchMobile() },
    );
    for (const node of this.resourceManager.nodes) {
      this.staticEntityLayer.addChild(node.view);
      if (!node.decorative) this.interaction.register(node);
    }
    this.staticEntityLayer.sortChildren();
    this.staticEntityLayer.sortableChildren = false;

    const spawnWorld = this.pickSpawnWorld(campTile);

    this.player = new Player(
      this.input,
      this.collisionGrid,
      spawnWorld.x,
      spawnWorld.y,
    );
    this.dynamicEntityLayer.addChild(this.player.view);

    this.camera = new Camera(
      this.worldContainer,
      this.viewportWidth,
      this.viewportHeight,
      this.islandMap.pixelWidth,
      this.islandMap.pixelHeight,
      { x: this.player.x, y: this.player.y },
    );
    this.syncWorldView();

    // HUD is added directly to the stage (not sceneScale) so it stays a
    // fixed, crisp overlay regardless of world zoom/scroll.
    this.hud = new HUD();
    this.hud.resize(this.app.screen.width, this.app.screen.height);
    this.hud.setObjective("Осмотрись.\nНайди свои вещи.");
    this.resourceInventory.onChange(() => this.refreshResourceUI());
    this.refreshResourceUI();
    this.app.stage.addChild(this.hud.view);

    this.storyOverlay.setHudHook((visible) => {
      this.hud.view.visible = visible;
    });
    this.storyOverlay.resize(this.app.screen.width, this.app.screen.height);

    const butterflyFrames = await Butterflies.loadFrames();
    const mobile = window.matchMedia("(pointer: coarse)").matches || Math.min(window.innerWidth, window.innerHeight) < 768;
    this.butterflies = new Butterflies(this.islandMap, butterflyFrames, mobile ? 4 : 9);
    for (const sprite of this.butterflies.sprites) {
      this.dynamicEntityLayer.addChild(sprite);
    }
    await this.audio.init();

    this.phase1 = new Phase1Director({
      overlay: this.storyOverlay,
      player: this.player,
      camp: this.camp,
      camera: this.camera,
      hud: this.hud,
      audio: this.audio,
      input: this.input,
      islandMap: this.islandMap,
      collision: this.collisionGrid,
      interaction: this.interaction,
      entityLayer: this.staticEntityLayer,
      dynamicEntityLayer: this.dynamicEntityLayer,
      islandPack,
      beach: spawnWorld,
    });

    // Lighting + evening sit above the world but below HUD text.
    this.sunsetOverlay.eventMode = "none";
    this.eveningOverlay.eventMode = "none";
    this.eveningOverlay.alpha = 0;
    this.drawSunsetOverlay();
    this.drawEveningOverlay();
    this.app.stage.addChildAt(this.sunsetOverlay, this.app.stage.getChildIndex(this.hud.view));
    this.app.stage.addChildAt(this.eveningOverlay, this.app.stage.getChildIndex(this.hud.view));
    // Story overlay must sit above world tint and evening wash.
    this.app.stage.addChild(this.storyOverlay.view);

    this.app.renderer.off("resize", this.coverStoryFade);
    this.app.renderer.on("resize", this.handleResize);
    this.app.ticker.add(this.tick);
    this.coverStoryFade();
    this.phase1.start();
    if (!this.storyOverlay.busy) this.storyOverlay.setFade(0, 1);
    this.app.canvas.style.visibility = "visible";
    this.startTicker();
    this.dismissBootWhenCovered();

    // TODO(enemies/NPCs): add an entities array here and update/iterate it
    // alongside `player` instead of special-casing a single entity.
  }

  private get viewportWidth(): number {
    return this.app.screen.width / this.renderScale;
  }

  private get viewportHeight(): number {
    return this.app.screen.height / this.renderScale;
  }

  private startTicker(): void {
    this.app.ticker.maxFPS = 0;
    this.app.ticker.minFPS = 0;
    if (isTouchMobile()) {
      this.app.ticker.start();
      return;
    }
    // Desktop: drive the ticker ourselves so vsync / 60Hz RAF is not a ceiling.
    this.app.ticker.stop();
    this.uncapped = true;
    const channel = new MessageChannel();
    this.uncapChannel = channel;
    channel.port1.onmessage = () => {
      if (!this.uncapped) return;
      this.app.ticker.update();
      channel.port2.postMessage(null);
    };
    channel.port2.postMessage(null);
  }

  private readonly coverStoryFade = (): void => {
    const w = Math.max(this.app.screen.width, window.innerWidth, 8);
    const h = Math.max(this.app.screen.height, window.innerHeight, 8);
    this.storyOverlay.setFade(1, 1);
    this.storyOverlay.resize(w, h);
  };

  private dismissBootWhenCovered(): void {
    if (this.bootDismissed) return;
    const hide = (): void => {
      if (this.bootDismissed) return;
      this.bootDismissed = true;
      document.getElementById("boot-screen")?.classList.add("boot-screen--hidden");
    };
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(hide);
    });
  }

  /** Finds the nearest walkable tile to (centerTileX, centerTileY), spiraling outward. Shared by camp + player spawn placement. */
  private findNearestWalkableTile(centerTileX: number, centerTileY: number): { tileX: number; tileY: number } | null {
    const maxRadius = Math.max(this.islandMap.widthTiles, this.islandMap.heightTiles);
    for (let radius = 0; radius < maxRadius; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const tx = centerTileX + dx;
          const ty = centerTileY + dy;
          if (this.collisionGrid.isWalkable(tx, ty)) {
            return { tileX: tx, tileY: ty };
          }
        }
      }
    }
    return null;
  }

  private pickSpawnWorld(campTile: { tileX: number; tileY: number }): { x: number; y: number } {
    const save = loadPhase1Save();
    if (save.complete) {
      const tile = this.findNearestWalkableTile(campTile.tileX + 4, campTile.tileY + 3) ?? campTile;
      const world = this.islandMap.tileToWorld(tile.tileX, tile.tileY);
      return { x: world.worldX + TILE_SIZE / 2, y: world.worldY + TILE_SIZE };
    }
    const beach = this.islandMap.findBeachSpawn();
    const tile = this.findNearestWalkableTile(beach.tileX, beach.tileY) ?? beach;
    const world = this.islandMap.tileToWorld(tile.tileX, tile.tileY);
    return { x: world.worldX + TILE_SIZE / 2, y: world.worldY + TILE_SIZE };
  }

  private readonly handleResize = (): void => {
    this.camera.resize(this.viewportWidth, this.viewportHeight);
    this.hud.resize(this.app.screen.width, this.app.screen.height);
    this.storyOverlay.resize(this.app.screen.width, this.app.screen.height);
    this.drawSunsetOverlay();
    this.drawEveningOverlay();
    this.syncWorldView(true);
  };

  private readonly tick = (): void => {
    if (isMobilePortrait()) return;

    const deltaMS = this.app.ticker.deltaMS;

    this.phase1.update(deltaMS);
    this.player.update(deltaMS);
    this.camera.update({ x: this.player.x, y: this.player.y - TILE_SIZE / 2 }, deltaMS);
    this.cullAccumMs += deltaMS;
    this.syncWorldView(this.cullAccumMs >= CULL_INTERVAL_MS);
    if (this.cullAccumMs >= CULL_INTERVAL_MS) this.cullAccumMs = 0;

    this.islandMap.update(deltaMS);
    this.resourceManager.update(deltaMS);
    this.camp.update(deltaMS);
    this.butterflies?.update(deltaMS);

    const playerTile = this.islandMap.worldToTile(this.player.x, this.player.y);
    this.audio.update(
      deltaMS,
      { x: this.player.x, y: this.player.y, moving: this.player.moving },
      {
        x: this.camp.worldX,
        y: this.camp.worldY,
        lit: this.camp.isFireAudible,
        strength: this.camp.currentLevel >= 2 ? 1 : 0.4,
      },
      {
        tile: this.islandMap.getTileAt(playerTile.tileX, playerTile.tileY),
        woodsDepth: this.islandMap.woodsDepth(playerTile.tileX, playerTile.tileY),
        night: this.phase1.nightAmount,
        streamDist: this.islandMap.nearestStreamDist(this.player.x, this.player.y),
      },
    );

    this.sortAccumMs += deltaMS;
    if (this.sortAccumMs >= SORT_INTERVAL_MS) {
      this.sortAccumMs = 0;
      this.dynamicEntityLayer.sortChildren();
    }

    const allowInteract = !this.phase1.blocksWorldInteract && !this.campPanelOpen;
    const promptLabel = this.interaction.update(this.input, this.player.x, this.player.y, allowInteract);
    if (!this.campPanelOpen && !this.phase1.blocksWorldInteract) {
      this.hud.setInteractionPrompt(promptLabel);
    } else if (!this.campPanelOpen) {
      this.hud.setInteractionPrompt(null);
    }

    if (this.campPanelOpen) {
      const dx = this.camp.worldX - this.player.x;
      const dy = this.camp.worldY - this.player.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > this.camp.interactionRadius * this.camp.interactionRadius) {
        this.closeCampPanel();
      }
    }

    this.hud.setStamina(this.player.getStaminaRatio());
    this.hud.update(this.app.ticker);

    this.eveningDarknessTarget = 0.08 + this.phase1.nightAmount * 0.5;
    this.sunsetOverlay.alpha = 1 - this.phase1.nightAmount * 0.9;
    this.updateEveningOverlay(deltaMS);
  };

  // --- Camp interaction / upgrade flow ---

  private onCampInteract(): void {
    if (this.campPanelOpen) {
      this.closeCampPanel();
      return;
    }
    this.campPanelOpen = true;
    this.hud.setInteractionPrompt(null);
    this.openOrRefreshCampPanel();
  }

  private openOrRefreshCampPanel(): void {
    this.hud.showCampPanel(
      this.camp.currentLevel,
      { wood: this.resourceInventory.get("wood"), stone: this.resourceInventory.get("stone") },
      { wood: CAMP_UPGRADE_COST_WOOD, stone: CAMP_UPGRADE_COST_STONE },
      () => this.attemptCampUpgrade(),
    );
  }

  private closeCampPanel(): void {
    this.campPanelOpen = false;
    this.hud.hideCampPanel();
  }

  private attemptCampUpgrade(): void {
    if (this.camp.currentLevel >= 2) return;
    const paid = this.resourceInventory.spend({ wood: CAMP_UPGRADE_COST_WOOD, stone: CAMP_UPGRADE_COST_STONE });
    if (!paid) {
      // Not enough resources — just refresh the panel so the red cost
      // numbers make it obvious what's missing, rather than doing nothing.
      this.openOrRefreshCampPanel();
      return;
    }

    this.camp.upgradeToLevel2();
    this.closeCampPanel();
    this.hud.showToast("ЛАГЕРЬ УЛУЧШЕН", 2200);
  }

  private refreshResourceUI(): void {
    this.hud.setResourceCounts({
      wood: this.resourceInventory.get("wood"),
      stone: this.resourceInventory.get("stone"),
      berries: this.resourceInventory.get("berries"),
    });
    if (this.campPanelOpen) this.openOrRefreshCampPanel();
  }

  private updateEveningOverlay(deltaMS: number): void {
    const current = this.eveningOverlay.alpha;
    if (Math.abs(current - this.eveningDarknessTarget) < 0.002) return;
    const t = smoothFactor(EVENING_FADE_STRENGTH, deltaMS);
    this.eveningOverlay.alpha = current + (this.eveningDarknessTarget - current) * t;
  }

  private drawEveningOverlay(): void {
    this.eveningOverlay.clear();
    this.eveningOverlay.rect(0, 0, this.app.screen.width, this.app.screen.height).fill(0x0a0e1a);
  }

  private drawSunsetOverlay(): void {
    this.sunsetOverlay.clear();
    this.sunsetOverlay
      .rect(0, 0, this.app.screen.width, this.app.screen.height)
      .fill({ color: 0xf2b889, alpha: 0.22 });
    this.sunsetOverlay.blendMode = "multiply";
  }

  private syncWorldView(cullNow = true): void {
    const view = this.camera.getWorldView(CHUNK_VIEW_MARGIN);
    this.islandMap.syncView(view);
    if (!cullNow) return;
    this.cullEntities(view);
  }

  private cullEntities(view: WorldView): void {
    const left = view.left - CULL_PAD;
    const right = view.right + CULL_PAD;
    const top = view.top - CULL_PAD;
    const bottom = view.bottom + CULL_PAD;
    this.cullLayer(this.staticEntityLayer, left, right, top, bottom);
    this.cullLayer(this.dynamicEntityLayer, left, right, top, bottom, this.player.view);
  }

  private cullLayer(
    layer: Container,
    left: number,
    right: number,
    top: number,
    bottom: number,
    alwaysShow?: Container,
  ): void {
    for (const child of layer.children) {
      if (child === alwaysShow) {
        child.renderable = true;
        continue;
      }
      if ((child as Container & { storyCullExempt?: boolean }).storyCullExempt) {
        child.renderable = true;
        continue;
      }
      child.renderable = child.x >= left && child.x <= right && child.y >= top && child.y <= bottom;
    }
  }

  public destroy(): void {
    this.uncapped = false;
    if (this.uncapChannel) {
      this.uncapChannel.port1.onmessage = null;
      this.uncapChannel = null;
    }
    this.app.ticker.remove(this.tick);
    this.app.renderer.off("resize", this.handleResize);
    this.touchControls?.destroy();
    this.mobileShell?.destroy();
    this.input.destroy();
    this.hud.destroy();
    this.audio.destroy();
    this.app.destroy(true, { children: true });
  }
}
