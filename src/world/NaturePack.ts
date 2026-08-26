import { Texture } from "pixi.js";
import { cropTexture } from "../utils/helpers";
import { SplitTree, splitTreeCrop } from "./IslandPack";

const LEAFY_TREES: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 4, y: 7, w: 105, h: 104 },
  { x: 116, y: 7, w: 106, h: 104 },
  { x: 5, y: 113, w: 83, h: 126 },
  { x: 227, y: 40, w: 42, h: 68 },
  { x: 103, y: 144, w: 47, h: 48 },
  { x: 171, y: 187, w: 43, h: 53 },
  { x: 107, y: 193, w: 43, h: 47 },
];

const PINE_TREES: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 34, y: 246, w: 74, h: 131 },
  { x: 114, y: 307, w: 41, h: 76 },
];

const DEAD_TREES: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 279, y: 19, w: 70, h: 89 },
  { x: 226, y: 123, w: 50, h: 110 },
  { x: 353, y: 50, w: 31, h: 62 },
  { x: 289, y: 149, w: 30, h: 40 },
  { x: 289, y: 200, w: 30, h: 37 },
];

const ROCK_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 128, y: 3, w: 79, h: 44 },
  { x: 48, y: 17, w: 32, h: 27 },
  { x: 18, y: 18, w: 20, h: 11 },
  { x: 17, y: 32, w: 28, h: 16 },
  { x: 0, y: 33, w: 15, h: 15 },
];

const RESOURCE_ROCK_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 48, y: 17, w: 32, h: 27 },
  { x: 128, y: 3, w: 79, h: 44 },
];

const BUSH_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 3, y: 18, w: 27, h: 30 },
  { x: 36, y: 16, w: 42, h: 32 },
  { x: 84, y: 6, w: 27, h: 42 },
  { x: 117, y: 4, w: 38, h: 44 },
];

const MUSHROOM_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [];

const FLOWER_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 97, y: 65, w: 14, h: 15 },
  { x: 114, y: 65, w: 11, h: 15 },
  { x: 129, y: 65, w: 14, h: 15 },
  { x: 146, y: 65, w: 12, h: 15 },
  { x: 161, y: 65, w: 14, h: 15 },
];

const GRASS_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 160, y: 80, w: 31, h: 31 },
  { x: 96, y: 90, w: 27, h: 21 },
  { x: 70, y: 88, w: 22, h: 22 },
  { x: 38, y: 85, w: 17, h: 20 },
  { x: 131, y: 80, w: 23, h: 19 },
  { x: 0, y: 99, w: 15, h: 12 },
  { x: 16, y: 96, w: 16, h: 12 },
];

const STUMP_CROPS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 0, y: 1, w: 27, h: 27 },
  { x: 35, y: 1, w: 20, h: 30 },
  { x: 69, y: 3, w: 19, h: 24 },
  { x: 104, y: 3, w: 13, h: 24 },
];

export interface NaturePackTextures {
  leafyTrees: SplitTree[];
  pineTrees: SplitTree[];
  deadTrees: Texture[];
  rocks: Texture[];
  resourceRocks: Texture[];
  bushes: Texture[];
  mushrooms: Texture[];
  flowers: Texture[];
  grasses: Texture[];
  stumps: Texture[];
  woodIcon: Texture;
  stoneIcon: Texture;
  berryIcon: Texture;
}

function cropAll(base: Texture, crops: ReadonlyArray<{ x: number; y: number; w: number; h: number }>): Texture[] {
  return crops.map((c) => cropTexture(base, c.x, c.y, c.w, c.h));
}

function splitAll(base: Texture, crops: ReadonlyArray<{ x: number; y: number; w: number; h: number }>): SplitTree[] {
  const out: SplitTree[] = [];
  for (const crop of crops) {
    const split = splitTreeCrop(base, crop);
    if (split) out.push(split);
  }
  return out;
}

export function buildNaturePack(
  trees: Texture | undefined,
  rocks: Texture | undefined,
  plants: Texture | undefined,
  stumps: Texture | undefined,
): NaturePackTextures | undefined {
  if (!trees || !rocks || !plants || !stumps) return undefined;

  const leafyTrees = splitAll(trees, LEAFY_TREES);
  const pineTrees = splitAll(trees, PINE_TREES);
  if (leafyTrees.length === 0) {
    console.warn("[NaturePack] Leafy tree split failed.");
    return undefined;
  }

  const bushTex = cropAll(plants, BUSH_CROPS);
  const rockTex = cropAll(rocks, ROCK_CROPS);
  const flowerTex = cropAll(plants, FLOWER_CROPS);

  return {
    leafyTrees,
    pineTrees,
    deadTrees: cropAll(trees, DEAD_TREES),
    rocks: rockTex,
    resourceRocks: cropAll(rocks, RESOURCE_ROCK_CROPS),
    bushes: bushTex,
    mushrooms: cropAll(plants, MUSHROOM_CROPS),
    flowers: flowerTex,
    grasses: cropAll(plants, GRASS_CROPS),
    stumps: cropAll(stumps, STUMP_CROPS),
    woodIcon: cropTexture(trees, 103, 144, 47, 48),
    stoneIcon: cropTexture(rocks, 0, 33, 15, 15),
    berryIcon: bushTex[0] ?? flowerTex[0]!,
  };
}
