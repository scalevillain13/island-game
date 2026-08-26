/**
 * Global tunables for the prototype. Keeping everything in one place makes
 * it easy to tweak feel (speed, camera smoothing, map size) without hunting
 * through the codebase.
 */

/** Size of one square tile, in pixels, at 1x (native pixel-art) scale. */
export const TILE_SIZE = 16;

/** Island grid size, in tiles. */
export const MAP_WIDTH_TILES = 252;
export const MAP_HEIGHT_TILES = 252;

/** Player movement speed, in pixels per second. Slightly up for the 3× island. */
export const PLAYER_SPEED = 110;

/**
 * Camera smoothing factor used for lerp-based following, per frame at 60fps.
 * Values closer to 1 = snappier/instant, closer to 0 = smoother/laggier.
 * Actual per-frame factor is scaled by deltaTime, see Camera.ts.
 */
export const CAMERA_LERP = 0.12;

/**
 * Logical viewport size in pixels (before the renderer's resolution/DPR
 * scaling). The renderer resizes to fill the window, but this is the
 * "design resolution" used for initial setup.
 */
export const VIEWPORT_WIDTH = 480;
export const VIEWPORT_HEIGHT = 270;

/**
 * How much the whole game view is scaled up so 16px tiles read clearly as
 * pixel art on modern screens. 3x means one tile = 48 screen pixels.
 */
export const RENDER_SCALE = 3;

/** Pick a render scale that keeps frame time stable on small screens. */
export function resolveRenderScale(screenW: number, screenH: number): number {
  const minSide = Math.min(screenW, screenH);
  if (minSide <= 430) return 2;
  if (minSide <= 500) return 2;
  if (minSide <= 768) return 2.5;
  if (minSide <= 1024) return 3;
  return 3;
}

/** Real-time night fade duration once night begins (ms). */
export const NIGHT_FADE_MS = 14_000;

/** Wall-clock delay before ambient night starts (~2 minutes). */
export const AMBIENT_NIGHT_DELAY_MS = 120_000;

// --- Interaction (Phase 2) ---
/** Key used for all world interactions (gather, camp, later: NPCs/chests/doors). */
export const INTERACT_KEY = "KeyE";

// --- Resource gathering (Phase 2) ---
/** Wood granted per successful E press on a tree. Full harvest takes RESOURCE_TREE_HITS presses. */
export const RESOURCE_TREE_YIELD = 1;
export const RESOURCE_TREE_HITS = 4;
export const RESOURCE_ROCK_YIELD = 1;
export const RESOURCE_BUSH_YIELD = 2;

export const RESOURCE_TREE_RESPAWN_MS = 30_000;
export const RESOURCE_ROCK_RESPAWN_MS = 45_000;
export const RESOURCE_BUSH_RESPAWN_MS = 20_000;

/** How close (in world px) the player must be to a resource node to gather it. */
export const RESOURCE_INTERACTION_RADIUS = 20;

// --- Camp (Phase 2) ---
export const CAMP_INTERACTION_RADIUS = 28;
export const CAMP_UPGRADE_COST_WOOD = 10;
export const CAMP_UPGRADE_COST_STONE = 5;

/** How far (in world px) resource nodes keep clear of the camp, so it never spawns boxed in. */
export const CAMP_RESOURCE_EXCLUSION_RADIUS = 40;
