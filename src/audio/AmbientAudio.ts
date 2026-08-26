/**
 * Layered ambient mix. Nothing blasts on a single loop — beds stay quiet,
 * birds never overlap, and the fire only comes forward near camp.
 */
const OCEAN_GAIN = 0.08;
const WIND1_GAIN = 0.045;
const WIND2_MAX = 0.035;
const BIRD_GAIN = 0.32;
const FIRE_GAIN_NEAR = 0.2;
const FIRE_HEAR_RADIUS = 160;
const FIRE_FULL_RADIUS = 36;
const RUSTLE_GAIN = 0.07;
const RUSTLE_COOLDOWN_MS = 420;
const BIRD_GAP_MIN_MS = 15_000;
const BIRD_GAP_MAX_MS = 40_000;
const NIGHT_GAIN = 0.07;
const FOREST_LEAVES_GAIN = 0.05;
const CREEK_GAIN_NEAR = 0.055;
const CREEK_HEAR_RADIUS = 150;
const CREEK_FULL_RADIUS = 28;

async function loadBuffer(ctx: AudioContext, path: string): Promise<AudioBuffer | undefined> {
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(String(res.status));
    const raw = await res.arrayBuffer();
    return await ctx.decodeAudioData(raw.slice(0));
  } catch (err) {
    console.warn(`[AmbientAudio] Failed to load ${path}`, err);
    return undefined;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private oceanGain: GainNode | null = null;
  private wind1Gain: GainNode | null = null;
  private wind2Gain: GainNode | null = null;
  private fireGain: GainNode | null = null;
  private nightGain: GainNode | null = null;
  private leavesGain: GainNode | null = null;
  private creekGain: GainNode | null = null;

  private birdBuffers: AudioBuffer[] = [];
  private rustleBuffer: AudioBuffer | undefined;
  private staticBuffer: AudioBuffer | undefined;
  private creakBuffer: AudioBuffer | undefined;
  private branchBuffer: AudioBuffer | undefined;
  private birdPlaying = false;
  private nextBirdInMs = 8000;
  private rustleCooldownMs = 0;
  private windPhase = 0;
  private oceanPhase = 0;
  private started = false;
  private unlocked = false;
  private woodsMix = 0;
  private nightMix = 0;
  private birdMute = 0;

  private readonly unlock = (): void => {
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.unlocked = true;
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
    window.removeEventListener("touchend", this.unlock);
  };

  public async init(): Promise<void> {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) {
      console.warn("[AmbientAudio] Web Audio not available.");
      return;
    }
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.ctx.destination);

    const [ocean, wind1, wind2, fire, bird1, bird2, rustle, night, leaves, radioStatic, creak, branch, creek] =
      await Promise.all([
        loadBuffer(this.ctx, "assets/audio/ambient/ocean.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/wind1.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/wind2.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/fire.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/bird1.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/bird2.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/leaves_crunching.wav"),
        loadBuffer(this.ctx, "assets/audio/ambient/night.mp3"),
        loadBuffer(this.ctx, "assets/audio/ambient/leaves-steps.mp3"),
        loadBuffer(this.ctx, "assets/audio/story/radio-static.mp3"),
        loadBuffer(this.ctx, "assets/audio/story/creak.mp3"),
        loadBuffer(this.ctx, "assets/audio/story/branch.mp3"),
        loadBuffer(this.ctx, "assets/audio/ambient/creek.mp3"),
      ]);

    this.oceanGain = this.startLoop(ocean, OCEAN_GAIN);
    this.wind1Gain = this.startLoop(wind1, WIND1_GAIN);
    this.wind2Gain = this.startLoop(wind2, 0.012);
    this.fireGain = this.startLoop(fire, 0);
    this.nightGain = this.startLoop(night, 0);
    this.leavesGain = this.startLoop(leaves, 0);
    this.creekGain = this.startLoop(creek, 0);
    if (bird1) this.birdBuffers.push(bird1);
    if (bird2) this.birdBuffers.push(bird2);
    this.rustleBuffer = rustle;
    this.staticBuffer = radioStatic;
    this.creakBuffer = creak;
    this.branchBuffer = branch;
    this.started = true;

    window.addEventListener("pointerdown", this.unlock);
    window.addEventListener("keydown", this.unlock);
    window.addEventListener("touchend", this.unlock);
  }

  public update(
    deltaMS: number,
    player: { x: number; y: number; moving: boolean },
    camp: { x: number; y: number; lit: boolean; strength: number },
    env: { tile: string; woodsDepth: number; night: number; streamDist: number },
  ): void {
    if (!this.started || !this.ctx) return;
    if (this.ctx.state === "suspended" && this.unlocked) void this.ctx.resume();

    const forestTile = env.tile === "WOODS" || env.tile === "FOREST";
    const woodsTarget = env.tile === "WOODS" ? Math.max(0.45, env.woodsDepth) : env.tile === "FOREST" ? 0.22 : 0;
    this.woodsMix = lerp(this.woodsMix, woodsTarget, 0.04);
    this.nightMix = lerp(this.nightMix, env.night, 0.02);

    this.oceanPhase += deltaMS * 0.00035;
    this.windPhase += deltaMS * 0.00022;
    const oceanMul = (1 - this.woodsMix * 0.82) * (1 - this.nightMix * 0.35);
    if (this.oceanGain) {
      this.oceanGain.gain.value = (OCEAN_GAIN + Math.sin(this.oceanPhase) * 0.015) * oceanMul;
    }
    const windMul = 1 + this.woodsMix * 0.7 + this.nightMix * 0.25;
    if (this.wind1Gain) {
      this.wind1Gain.gain.value = WIND1_GAIN * windMul;
    }
    if (this.wind2Gain) {
      const t = 0.5 + 0.5 * Math.sin(this.windPhase);
      this.wind2Gain.gain.value = (0.01 + t * WIND2_MAX) * windMul;
    }
    if (this.nightGain) {
      this.nightGain.gain.value = lerp(this.nightGain.gain.value, NIGHT_GAIN * this.nightMix, 0.04);
    }
    if (this.leavesGain) {
      const leaves = this.woodsMix * FOREST_LEAVES_GAIN * (player.moving ? 1 : 0.45);
      this.leavesGain.gain.value = lerp(this.leavesGain.gain.value, leaves, 0.06);
    }

    this.birdMute = this.woodsMix * 0.7 + this.nightMix * 0.85;
    this.updateFire(player, camp);
    this.updateCreek(env.streamDist);
    this.updateBirds(deltaMS);
    this.updateRustle(deltaMS, player.moving, env.tile, forestTile);
  }

  public playCreak(): void {
    this.playBuffer(this.creakBuffer, 0.45);
  }
  public playStatic(): void {
    this.playBuffer(this.staticBuffer, 0.38);
  }
  public playBranch(): void {
    this.playBuffer(this.branchBuffer, 0.5);
  }

  public destroy(): void {
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
    void this.ctx?.close();
    this.ctx = null;
  }

  private playBuffer(buffer: AudioBuffer | undefined, gainValue: number): void {
    if (!this.ctx || !this.master || !buffer) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = gainValue;
    src.connect(gain);
    gain.connect(this.master);
    src.start();
  }

  private startLoop(buffer: AudioBuffer | undefined, gainValue: number): GainNode | null {
    if (!this.ctx || !this.master || !buffer) return null;
    const gain = this.ctx.createGain();
    gain.gain.value = gainValue;
    gain.connect(this.master);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(gain);
    src.start();
    return gain;
  }

  private updateFire(
    player: { x: number; y: number },
    camp: { x: number; y: number; lit: boolean; strength: number },
  ): void {
    if (!this.fireGain) return;
    if (!camp.lit) {
      this.fireGain.gain.value = lerp(this.fireGain.gain.value, 0, 0.08);
      return;
    }
    const dx = player.x - camp.x;
    const dy = player.y - camp.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    let target = 0;
    if (dist < FIRE_HEAR_RADIUS) {
      const t = 1 - Math.max(0, dist - FIRE_FULL_RADIUS) / (FIRE_HEAR_RADIUS - FIRE_FULL_RADIUS);
      target = FIRE_GAIN_NEAR * t * t * camp.strength;
    }
    this.fireGain.gain.value = lerp(this.fireGain.gain.value, target, 0.06);
  }

  private updateCreek(streamDist: number): void {
    if (!this.creekGain) return;
    let target = 0;
    if (streamDist < CREEK_HEAR_RADIUS) {
      const t = 1 - Math.max(0, streamDist - CREEK_FULL_RADIUS) / (CREEK_HEAR_RADIUS - CREEK_FULL_RADIUS);
      target = CREEK_GAIN_NEAR * t * t;
    }
    this.creekGain.gain.value = lerp(this.creekGain.gain.value, target, 0.06);
  }

  private updateBirds(deltaMS: number): void {
    if (this.birdPlaying || this.birdBuffers.length === 0) return;
    this.nextBirdInMs -= deltaMS * (1 - this.birdMute * 0.85);
    if (this.nextBirdInMs > 0) return;
    if (this.birdMute > 0.8 && Math.random() < 0.7) {
      this.nextBirdInMs = BIRD_GAP_MIN_MS;
      return;
    }
    this.playBird();
  }

  private playBird(): void {
    if (!this.ctx || !this.master) return;
    const buffer = this.birdBuffers[Math.floor(Math.random() * this.birdBuffers.length)]!;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.94 + Math.random() * 0.1;
    const gain = this.ctx.createGain();
    gain.gain.value = BIRD_GAIN * (0.75 + Math.random() * 0.25) * (1 - this.birdMute);
    src.connect(gain);
    gain.connect(this.master);
    this.birdPlaying = true;
    src.onended = () => {
      this.birdPlaying = false;
      this.nextBirdInMs = BIRD_GAP_MIN_MS + Math.random() * (BIRD_GAP_MAX_MS - BIRD_GAP_MIN_MS);
    };
    src.start();
  }

  private updateRustle(deltaMS: number, moving: boolean, tile: string, forest: boolean): void {
    this.rustleCooldownMs -= deltaMS;
    if (!moving || this.rustleCooldownMs > 0) return;
    if (tile !== "GRASS" && tile !== "FOREST" && tile !== "PATH" && tile !== "WOODS") return;
    this.playRustle(forest ? 0.9 : 1);
    this.rustleCooldownMs = RUSTLE_COOLDOWN_MS + Math.random() * 180;
  }

  private playRustle(gainMul: number): void {
    if (!this.ctx || !this.master || !this.rustleBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.rustleBuffer;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const gain = this.ctx.createGain();
    gain.gain.value = RUSTLE_GAIN * gainMul;
    src.connect(gain);
    gain.connect(this.master);
    src.start();
  }
}
