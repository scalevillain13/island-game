import { Texture } from "pixi.js";
import { AssetLoader } from "../core/AssetLoader";

/** Scale a texture to a target height in world pixels (nearest-neighbour). */
export function storyTargetScale(texture: Texture, targetHeight: number): number {
  return targetHeight / Math.max(texture.height, 1);
}

function canvasTexture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Texture.WHITE;
  ctx.imageSmoothingEnabled = false;
  paint(ctx);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = "nearest";
  texture.source.autoGenerateMipmaps = false;
  return texture;
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/** Story props: canvas art for world visibility; PNGs only in inspect overlay when small enough. */
export const StoryArt = {
  backpack(): Texture {
    return canvasTexture(24, 24, (ctx) => {
      px(ctx, 6, 8, 12, 13, "#5a3820");
      px(ctx, 7, 9, 10, 11, "#8a5a32");
      px(ctx, 9, 4, 6, 4, "#3d2818");
      px(ctx, 10, 11, 4, 4, "#e8c868");
      px(ctx, 4, 10, 3, 3, "#3d2818");
      px(ctx, 17, 10, 3, 3, "#3d2818");
      px(ctx, 8, 7, 8, 1, "#2a1a10");
    });
  },

  radio(): Texture {
    return canvasTexture(20, 16, (ctx) => {
      px(ctx, 2, 6, 16, 9, "#4a4038");
      px(ctx, 3, 7, 14, 7, "#6a5c4e");
      px(ctx, 4, 8, 3, 3, "#1a1814");
      px(ctx, 10, 8, 5, 3, "#7aad58");
      px(ctx, 14, 1, 2, 8, "#d8d0bc");
      px(ctx, 13, 1, 4, 2, "#9a9080");
    });
  },

  photo(flipped: boolean): Texture {
    if (flipped) {
      const raw = AssetLoader.get("storyPhotoBack");
      if (raw && raw.height <= 128) return raw;
      return canvasTexture(64, 42, (ctx) => {
        px(ctx, 0, 0, 64, 42, "#cbb892");
        px(ctx, 3, 3, 58, 36, "#efe4c4");
        px(ctx, 5, 5, 54, 32, "#e8d7ae");
        px(ctx, 48, 8, 8, 6, "#d2b48c");
        ctx.fillStyle = "#5a2c24";
        ctx.font = "bold 7px Tahoma, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("ТЫ УЖЕ", 32, 18);
        ctx.fillText("БЫЛ ЗДЕСЬ", 32, 28);
      });
    }
    const raw = AssetLoader.get("storyPhoto");
    if (raw && raw.height <= 128) return raw;
    return canvasTexture(64, 42, (ctx) => {
      px(ctx, 0, 0, 64, 42, "#d8c9a4");
      px(ctx, 3, 3, 58, 36, "#6a8aa8");
      px(ctx, 3, 22, 58, 17, "#7a9a58");
      px(ctx, 26, 16, 14, 8, "#8b6a3c");
      px(ctx, 28, 12, 10, 6, "#c4b48a");
      px(ctx, 8, 26, 6, 4, "#c45a3a");
      figure(ctx, 14, 24, "#3d4a38", "#c9a07a");
      figure(ctx, 28, 23, "#4a3a2a", "#d2b08a");
      figure(ctx, 42, 24, "#2f3d4a", "#c9a07a");
      ctx.fillStyle = "#5a3c28";
      ctx.font = "5px monospace";
      ctx.textAlign = "right";
      ctx.fillText("03.05", 60, 40);
    });
  },

  wreck(): Texture {
    return canvasTexture(48, 22, (ctx) => {
      px(ctx, 4, 12, 40, 6, "#6b5340");
      px(ctx, 6, 10, 36, 3, "#8a6a4c");
      px(ctx, 8, 8, 10, 3, "#5a4434");
      px(ctx, 28, 7, 8, 4, "#4a382c");
      px(ctx, 22, 2, 2, 10, "#3d3026");
      px(ctx, 2, 14, 6, 3, "#5a4434");
      px(ctx, 40, 15, 7, 3, "#4a382c");
    });
  },

  bottle(): Texture {
    return canvasTexture(8, 12, (ctx) => {
      px(ctx, 3, 0, 2, 2, "#cfd8d0");
      px(ctx, 2, 2, 4, 8, "#6a9aaa");
      px(ctx, 3, 3, 2, 5, "#8ec0c8");
    });
  },

  cloth(): Texture {
    return canvasTexture(12, 8, (ctx) => {
      px(ctx, 1, 2, 10, 4, "#7a6a58");
      px(ctx, 2, 1, 6, 2, "#8a7864");
    });
  },

  carvedBark(): Texture {
    return canvasTexture(16, 20, (ctx) => {
      px(ctx, 4, 0, 8, 20, "#5a3c28");
      px(ctx, 5, 1, 6, 18, "#6b4a32");
      ctx.fillStyle = "#1a120c";
      ctx.font = "4px monospace";
      ctx.textAlign = "center";
      ctx.fillText("0305", 8, 12);
    });
  },
};

function figure(ctx: CanvasRenderingContext2D, x: number, y: number, shirt: string, skin: string): void {
  px(ctx, x + 1, y - 8, 3, 3, skin);
  px(ctx, x, y - 5, 5, 6, shirt);
  px(ctx, x, y + 1, 2, 4, "#2a2a28");
  px(ctx, x + 3, y + 1, 2, 4, "#2a2a28");
}
