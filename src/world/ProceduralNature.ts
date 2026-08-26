import { Graphics, Renderer, Texture } from "pixi.js";

/**
 * The dropped tileset ("Water and Island tiles.png") only has flat
 * leaf-tuft and pebble icons — no tree trunks, no tall cliff/mountain art
 * (see TileTextures.ts). Rather than fake a mismatched look with the wrong
 * assets, these are drawn procedurally with Graphics and baked into real
 * textures ONCE via `renderer.generateTexture()` — then reused via Sprite
 * for every placed instance, so this never runs per-tile, only a handful
 * of times at startup.
 */

const TREE_VARIANTS = 4;
const MOUNTAIN_VARIANTS = 3;

export function buildTreeTextures(renderer: Renderer): Texture[] {
  const textures: Texture[] = [];
  for (let i = 0; i < TREE_VARIANTS; i++) {
    const g = drawTree(i);
    textures.push(renderer.generateTexture(g));
    g.destroy();
  }
  return textures;
}

/** A short cut stump left behind while a chopped tree is respawning. */
export function buildTreeStumpTexture(renderer: Renderer): Texture {
  const g = drawStump();
  const texture = renderer.generateTexture(g);
  g.destroy();
  return texture;
}

export function buildMountainTextures(renderer: Renderer): Texture[] {
  const textures: Texture[] = [];
  for (let i = 0; i < MOUNTAIN_VARIANTS; i++) {
    const g = drawMountain(i);
    textures.push(renderer.generateTexture(g));
    g.destroy();
  }
  return textures;
}

/** A real trunk + a layered, shaded canopy — not just a flat leaf tuft. Anchor at (0, 0) local = ground/base point. */
function drawTree(variant: number): Graphics {
  const g = new Graphics();
  const trunkHeight = 11 + (variant % 3) * 2;
  const trunkWidth = 4;

  g.rect(-trunkWidth / 2, -trunkHeight, trunkWidth, trunkHeight).fill(0x5a3d24);
  g.rect(-1, -trunkHeight, 1, trunkHeight).fill(0x76512f); // sunlit edge strip
  g.rect(1, -trunkHeight, 1, trunkHeight).fill(0x40291a); // shadow edge strip
  g.ellipse(0, -1, trunkWidth * 0.9, 2).fill({ color: 0x000000, alpha: 0.18 }); // root shadow

  const canopyBaseY = -trunkHeight - 5 - (variant % 2) * 3;
  const canopyR = 10 + (variant % 3) * 1.5;

  g.circle(0, canopyBaseY + canopyR * 0.35, canopyR).fill(0x275a30);
  g.circle(-canopyR * 0.4, canopyBaseY, canopyR * 0.85).fill(0x2f6b3a);
  g.circle(canopyR * 0.35, canopyBaseY + canopyR * 0.1, canopyR * 0.72).fill(0x264f2c);
  g.circle(-canopyR * 0.28, canopyBaseY - canopyR * 0.32, canopyR * 0.42).fill(0x4a9a54); // sunlit highlight

  return g;
}

function drawStump(): Graphics {
  const g = new Graphics();
  g.ellipse(0, -0.5, 5, 2).fill({ color: 0x000000, alpha: 0.18 });
  g.ellipse(0, -2, 5, 2.5).fill(0x5a3d24);
  g.ellipse(0, -2.6, 3.6, 1.7).fill(0x8a6440);
  g.ellipse(0, -2.6, 3.6, 1.7).stroke({ color: 0x4a3018, width: 0.6 });
  g.moveTo(-2, -2.6).lineTo(2.4, -2.2).stroke({ color: 0x6b4a2f, width: 0.5, alpha: 0.7 }); // growth ring
  return g;
}

/**
 * A tall, hand-shaded rock formation (multi-tier silhouette + highlight
 * ridge + crevice lines + scree at the base) — meant to read as an actual
 * elevated mountain outcrop, not a scaled-up pebble icon.
 */
function drawMountain(variant: number): Graphics {
  const g = new Graphics();
  const baseWidth = 22 + variant * 2;
  const height = 32 + variant * 5;

  g.ellipse(0, -1, baseWidth * 0.42, 3).fill({ color: 0x000000, alpha: 0.2 });

  g.moveTo(-baseWidth / 2, 0)
    .lineTo(-baseWidth / 2 + 3, -height * 0.35)
    .lineTo(-4 - variant, -height * 0.72)
    .lineTo(0, -height)
    .lineTo(5 + variant, -height * 0.68)
    .lineTo(baseWidth / 2 - 2, -height * 0.4)
    .lineTo(baseWidth / 2, 0)
    .closePath()
    .fill(0x76797d);

  // Shadow side (rock face turned away from the light).
  g.moveTo(1, -height * 0.94)
    .lineTo(5 + variant, -height * 0.68)
    .lineTo(baseWidth / 2 - 2, -height * 0.4)
    .lineTo(baseWidth / 2, 0)
    .lineTo(baseWidth / 2 - 7, 0)
    .lineTo(2, -height * 0.55)
    .closePath()
    .fill(0x585c60);

  // Sunlit highlight ridge.
  g.moveTo(-baseWidth / 2 + 3, -height * 0.35)
    .lineTo(-4 - variant, -height * 0.72)
    .lineTo(0, -height)
    .lineTo(-1.5, -height * 0.9)
    .lineTo(-3 - variant, -height * 0.68)
    .lineTo(-baseWidth / 2 + 6, -height * 0.37)
    .closePath()
    .fill({ color: 0x9b9ea0, alpha: 0.85 });

  // Crevice lines for texture.
  for (let i = 0; i < 4; i++) {
    const t = 0.22 + i * 0.17;
    g.moveTo(-baseWidth / 2 + 5 + i * 3, -height * t)
      .lineTo(-baseWidth / 2 + 9 + i * 3, -height * (t + 0.1))
      .stroke({ color: 0x4b4e51, width: 1, alpha: 0.55 });
  }

  // Scree / small stones at the foot, grounding it against the tile floor.
  g.ellipse(-baseWidth * 0.22, -1, 4, 1.6).fill(0x6d7174);
  g.ellipse(baseWidth * 0.18, -1, 4.5, 1.8).fill(0x6d7174);
  g.ellipse(0, -0.5, 6, 1.8).fill(0x63676a);

  return g;
}
