import { Container, Sprite, Texture } from 'pixi.js';
import { QUALITY_BUDGETS, WORLD, type QualityLevel } from '../data/constants';
import { windSpeedMS } from '../sim/atmosphere';
import { sampleTerrainHeight, type TerrainData } from '../sim/terrain';
import type { Camera } from './camera';

export type ParticleKind = 'smoke' | 'fire' | 'spark' | 'dust' | 'ring' | 'flash' | 'debris' | 'spaceSphere' | 'spaceFrag' | 'chaff';

interface Particle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  sizeStartM: number;
  sizeEndM: number;
  minPx: number;
  maxPx: number;
  color: number;
  alphaStart: number;
  alphaEnd: number;
  drag: number;
  gravityScale: number;
  rotation: number;
  rotSpeed: number;
  additive: boolean;
}

export interface SpriteDebris {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  life: number;
  maxLife: number;
  scaleM: number;
  inSpace: boolean;
  smokeTimer: number;
  baseScaleY: number;
}

function makeSoftCircleTexture(size: number, innerColor: string, midColor: string, outerAlpha = 0): Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const r = size * 0.5;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, innerColor);
  g.addColorStop(0.45, midColor);
  g.addColorStop(1, `rgba(255,255,255,${outerAlpha})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return Texture.from(c);
}

function makeRingTexture(size: number): Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const r = size * 0.5;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.84, 0, Math.PI * 2);
  ctx.lineWidth = size * 0.08;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.stroke();
  return Texture.from(c);
}

function makeSmokePuffTexture(size: number): Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const blobs = [
    [0.5, 0.5, 0.36],
    [0.34, 0.45, 0.25],
    [0.64, 0.46, 0.24],
    [0.46, 0.34, 0.24],
    [0.54, 0.64, 0.22],
  ];
  for (const [bx, by, br] of blobs) {
    const cx = bx * size;
    const cy = by * size;
    const rad = br * size;
    const g = ctx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.65)');
    g.addColorStop(0.6, 'rgba(235,240,248,0.28)');
    g.addColorStop(1, 'rgba(220,226,236,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

export class ParticleSystem {
  public readonly container = new Container();
  private readonly normalLayer = new Container();
  private readonly additiveLayer = new Container();
  private readonly debrisLayer = new Container();

  private pool: Particle[] = [];
  private sprites: Sprite[] = [];
  private freeIdx = 0;
  private maxParticles = 2000;
  private debris: SpriteDebris[] = [];

  private readonly texGlow: Texture;
  private readonly texSmoke: Texture;
  private readonly texRing: Texture;
  private readonly texSpark: Texture;

  // Dynamic glow spots for night-mode terrain lighting
  public activeLightGlows: Array<{ x: number; y: number; radiusM: number; color: number; alpha: number }> = [];

  constructor(quality: QualityLevel = 'medium') {
    this.texGlow = makeSoftCircleTexture(64, 'rgba(255,255,255,1)', 'rgba(255,230,170,0.6)');
    this.texSmoke = makeSmokePuffTexture(64);
    this.texRing = makeRingTexture(128);
    this.texSpark = makeSoftCircleTexture(32, 'rgba(255,255,255,1)', 'rgba(255,210,120,0.85)');

    this.container.addChild(this.normalLayer, this.debrisLayer, this.additiveLayer);
    this.setQuality(quality);
  }

  public setQuality(quality: QualityLevel): void {
    const budget = QUALITY_BUDGETS[quality].maxParticles;
    this.maxParticles = budget;
    while (this.pool.length < budget) {
      const p: Particle = {
        active: false,
        kind: 'smoke',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        sizeStartM: 20,
        sizeEndM: 40,
        minPx: 2,
        maxPx: 200,
        color: 0xffffff,
        alphaStart: 1,
        alphaEnd: 0,
        drag: 0.4,
        gravityScale: 0,
        rotation: 0,
        rotSpeed: 0,
        additive: false,
      };
      const sp = new Sprite(this.texSmoke);
      sp.anchor.set(0.5);
      sp.visible = false;
      this.normalLayer.addChild(sp);
      this.pool.push(p);
      this.sprites.push(sp);
    }
  }

  public clear(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
      this.sprites[i].visible = false;
    }
    for (const d of this.debris) {
      d.sprite.destroy();
    }
    this.debris.length = 0;
    this.activeLightGlows.length = 0;
  }

  private alloc(): { p: Particle; sp: Sprite } {
    const limit = Math.min(this.maxParticles, this.pool.length);
    for (let tries = 0; tries < 24; tries++) {
      const idx = (this.freeIdx + tries) % limit;
      if (!this.pool[idx].active) {
        this.freeIdx = (idx + 1) % limit;
        return { p: this.pool[idx], sp: this.sprites[idx] };
      }
    }
    // Overwrite oldest ring-buffer slot if saturated
    const idx = this.freeIdx % limit;
    this.freeIdx = (idx + 1) % limit;
    return { p: this.pool[idx], sp: this.sprites[idx] };
  }

  public spawn(opts: Partial<Particle> & { x: number; y: number; kind: ParticleKind }): void {
    const { p, sp } = this.alloc();
    p.active = true;
    p.kind = opts.kind;
    p.x = opts.x;
    p.y = opts.y;
    p.vx = opts.vx ?? 0;
    p.vy = opts.vy ?? 0;
    p.life = 0;
    p.maxLife = opts.maxLife ?? 1.2;
    p.sizeStartM = opts.sizeStartM ?? 30;
    p.sizeEndM = opts.sizeEndM ?? p.sizeStartM * 2;
    p.minPx = opts.minPx ?? 2.5;
    p.maxPx = opts.maxPx ?? 220;
    p.color = opts.color ?? 0xffffff;
    p.alphaStart = opts.alphaStart ?? 0.9;
    p.alphaEnd = opts.alphaEnd ?? 0;
    p.drag = opts.drag ?? 0.35;
    p.gravityScale = opts.gravityScale ?? 0;
    p.rotation = opts.rotation ?? Math.random() * Math.PI * 2;
    p.rotSpeed = opts.rotSpeed ?? 0;
    p.additive = Boolean(opts.additive);

    // Move sprite to right blend layer if needed
    const targetParent = p.additive ? this.additiveLayer : this.normalLayer;
    if (sp.parent !== targetParent) {
      targetParent.addChild(sp);
    }
    sp.blendMode = p.additive ? 'add' : 'normal';

    if (p.kind === 'ring' || p.kind === 'spaceSphere') sp.texture = this.texRing;
    else if (p.kind === 'smoke' || p.kind === 'dust') sp.texture = this.texSmoke;
    else if (p.kind === 'spark' || p.kind === 'spaceFrag' || p.kind === 'chaff') sp.texture = this.texSpark;
    else sp.texture = this.texGlow;

    sp.tint = p.color;
    sp.visible = true;
  }

  public addSpriteDebris(
    texture: Texture,
    x: number,
    y: number,
    vx: number,
    vy: number,
    heading: number,
    scaleM: number,
    baseScaleY = 1,
    inSpace = false
  ): void {
    const sp = new Sprite(texture);
    sp.anchor.set(0.5);
    this.debrisLayer.addChild(sp);
    this.debris.push({
      sprite: sp,
      x,
      y,
      vx,
      vy,
      rotation: heading,
      rotSpeed: (Math.random() - 0.5) * 7.5,
      life: 0,
      maxLife: inSpace ? 7.5 : 8.5,
      scaleM,
      inSpace,
      smokeTimer: 0,
      baseScaleY,
    });
    if (this.debris.length > 64) {
      const old = this.debris.shift()!;
      old.sprite.destroy();
    }
  }

  /**
   * Realistic cold launch puff + dust ring (S-400) or hot blast (Akash / PAD).
   */
  public emitLaunch(x: number, y: number, style: 'cold' | 'hot'): void {
    if (style === 'cold') {
      // Tube cap pop gas cloud + ground dust ring
      for (let i = 0; i < 18; i++) {
        const ang = Math.PI * (0.1 + 0.8 * Math.random());
        const spd = 25 + Math.random() * 55;
        this.spawn({
          kind: 'smoke',
          x: x + (Math.random() - 0.5) * 18,
          y: y + 4,
          vx: Math.cos(ang) * spd * (i % 2 === 0 ? 1 : -1) * 0.4,
          vy: Math.sin(ang) * spd * 0.8,
          maxLife: 1.6 + Math.random() * 1.4,
          sizeStartM: 28,
          sizeEndM: 145,
          minPx: 6,
          color: 0xe6eaf0,
          alphaStart: 0.72,
          drag: 1.1,
        });
      }
      // Expanding ground dust ring
      for (let i = 0; i < 14; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        this.spawn({
          kind: 'dust',
          x: x + side * (12 + Math.random() * 15),
          y: y - 10,
          vx: side * (65 + Math.random() * 85),
          vy: 14 + Math.random() * 28,
          maxLife: 2.2 + Math.random() * 1.2,
          sizeStartM: 32,
          sizeEndM: 190,
          minPx: 7,
          color: 0xc2b29c,
          alphaStart: 0.55,
          drag: 1.4,
        });
      }
    } else {
      // Hot rail blast flame + thick smoke
      this.spawn({
        kind: 'flash',
        x,
        y,
        maxLife: 0.25,
        sizeStartM: 140,
        sizeEndM: 340,
        minPx: 26,
        color: 0xffd27a,
        alphaStart: 1,
        additive: true,
      });
      for (let i = 0; i < 22; i++) {
        this.spawn({
          kind: 'smoke',
          x: x + (Math.random() - 0.5) * 30,
          y: y - 4,
          vx: (Math.random() - 0.5) * 110,
          vy: 10 + Math.random() * 45,
          maxLife: 2.4 + Math.random() * 1.6,
          sizeStartM: 45,
          sizeEndM: 260,
          minPx: 8,
          color: i < 8 ? 0xffbb66 : 0xcbd5e1,
          alphaStart: 0.72,
          drag: 1.15,
          additive: i < 6,
        });
      }
    }
  }

  public emitMotorIgnite(x: number, y: number, heading: number): void {
    const backX = -Math.cos(heading);
    const backY = -Math.sin(heading);
    this.spawn({
      kind: 'flash',
      x,
      y,
      maxLife: 0.22,
      sizeStartM: 110,
      sizeEndM: 320,
      minPx: 28,
      color: 0xfff0c2,
      alphaStart: 1,
      additive: true,
    });
    for (let i = 0; i < 16; i++) {
      const spread = (Math.random() - 0.5) * 0.75;
      const spd = 120 + Math.random() * 220;
      const bx = Math.cos(Math.atan2(backY, backX) + spread) * spd;
      const by = Math.sin(Math.atan2(backY, backX) + spread) * spd;
      this.spawn({
        kind: i < 6 ? 'fire' : 'smoke',
        x,
        y,
        vx: bx,
        vy: by,
        maxLife: i < 6 ? 0.35 + Math.random() * 0.25 : 2.1 + Math.random() * 1.2,
        sizeStartM: i < 6 ? 40 : 52,
        sizeEndM: i < 6 ? 130 : 280,
        minPx: 6,
        color: i < 6 ? 0xffa742 : 0xdde3eb,
        alphaStart: i < 6 ? 0.95 : 0.7,
        drag: 1.3,
        additive: i < 6,
      });
    }
  }

  /**
   * Emits altitude-aware missile exhaust plume & expanding wind-drifted smoke puff.
   */
  public emitExhaust(x: number, y: number, heading: number, altM: number, thrustFrac: number, isInterceptor: boolean): void {
    if (thrustFrac <= 0.02) return;
    const backX = -Math.cos(heading);
    const backY = -Math.sin(heading);
    // Exhaust plume widens dramatically in thin high-altitude air!
    const thinFactor = Math.min(3.0, 1 + Math.max(0, altM - 8_000) / 28_000);

    // Hot nozzle flame
    this.spawn({
      kind: 'fire',
      x: x + backX * 8,
      y: y + backY * 8,
      vx: backX * (isInterceptor ? 260 : 120) + (Math.random() - 0.5) * 25,
      vy: backY * (isInterceptor ? 260 : 120) + (Math.random() - 0.5) * 25,
      maxLife: 0.14 + Math.random() * 0.08,
      sizeStartM: (isInterceptor ? 18 : 12) * thinFactor,
      sizeEndM: (isInterceptor ? 44 : 26) * thinFactor,
      minPx: isInterceptor ? 5 : 3,
      color: thrustFrac > 0.8 ? 0xffe4a0 : 0xff9b40,
      alphaStart: 0.92,
      drag: 0.6,
      additive: true,
    });

    // Smoke puff thins and vanishes above 40 km
    if (altM < WORLD.THIN_TRAIL_ALT_M && Math.random() < (isInterceptor ? 0.85 : 0.45)) {
      const smokeFade = Math.max(0.15, 1 - altM / WORLD.THIN_TRAIL_ALT_M);
      this.spawn({
        kind: 'smoke',
        x: x + backX * 14,
        y: y + backY * 14,
        vx: backX * 30 + (Math.random() - 0.5) * 22,
        vy: backY * 30 + (Math.random() - 0.5) * 22,
        maxLife: (isInterceptor ? 3.2 : 2.1) * smokeFade + 0.4,
        sizeStartM: isInterceptor ? 26 : 16,
        sizeEndM: (isInterceptor ? 210 : 110) * thinFactor,
        minPx: 4,
        color: isInterceptor ? 0xe8edf3 : 0xd1d8e0,
        alphaStart: 0.48 * smokeFade,
        drag: 1.0,
      });
    }
  }

  public emitCountermeasure(x: number, y: number, vx: number, vy: number): void {
    for (let i = 0; i < 6; i++) {
      this.spawn({
        kind: 'chaff',
        x,
        y,
        vx: vx + (Math.random() - 0.5) * 55,
        vy: vy - 18 - Math.random() * 45,
        maxLife: 1.4 + Math.random() * 0.8,
        sizeStartM: 20,
        sizeEndM: 48,
        minPx: 4,
        color: i % 2 === 0 ? 0xfff3c4 : 0xffb347,
        alphaStart: 0.95,
        drag: 0.9,
        gravityScale: 0.4,
        additive: true,
      });
    }
  }

  /**
   * Realistic explosion:
   * - Atmospheric (< 85 km): blinding flash, fireball, shock ring, sparks, curling smoke, falling burning debris.
   * - Space (>= 85 km): clean expanding glowing sphere + straight-flying kinetic fragments, zero smoke!
   */
  public emitExplosion(x: number, y: number, radiusM: number, altM: number): void {
    const inSpace = altM >= WORLD.SPACE_ALT_M;
    const scale = Math.max(0.6, Math.min(2.6, radiusM / 95));

    if (inSpace) {
      this.spawn({
        kind: 'flash',
        x,
        y,
        maxLife: 0.35,
        sizeStartM: 120 * scale,
        sizeEndM: 680 * scale,
        minPx: 32,
        color: 0xdbeafe,
        alphaStart: 1,
        additive: true,
      });
      this.spawn({
        kind: 'spaceSphere',
        x,
        y,
        maxLife: 1.65,
        sizeStartM: 120 * scale,
        sizeEndM: 2400 * scale,
        minPx: 14,
        maxPx: 360,
        color: 0x93c5fd,
        alphaStart: 0.88,
        additive: true,
      });
      // Straight-flying kinetic debris fragments (no drag, no smoke!)
      for (let i = 0; i < 36; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (240 + Math.random() * 980) * scale;
        this.spawn({
          kind: 'spaceFrag',
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          maxLife: 2.2 + Math.random() * 2.2,
          sizeStartM: 22 * scale,
          sizeEndM: 8 * scale,
          minPx: 2.5,
          color: i % 3 === 0 ? 0xffffff : 0xfde68a,
          alphaStart: 1,
          drag: 0,
          gravityScale: 0,
          additive: true,
        });
      }
      return;
    }

    // Atmospheric explosion
    this.spawn({
      kind: 'flash',
      x,
      y,
      maxLife: 0.22,
      sizeStartM: 220 * scale,
      sizeEndM: 920 * scale,
      minPx: 42,
      maxPx: 420,
      color: 0xfff8dc,
      alphaStart: 1,
      additive: true,
    });

    // Pressure shock ring
    this.spawn({
      kind: 'ring',
      x,
      y,
      maxLife: 0.72,
      sizeStartM: 90 * scale,
      sizeEndM: 1550 * scale,
      minPx: 18,
      maxPx: 380,
      color: 0xffe8c2,
      alphaStart: 0.75,
      additive: true,
    });

    // Fireball core
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (35 + Math.random() * 195) * scale;
      this.spawn({
        kind: 'fire',
        x: x + (Math.random() - 0.5) * 30 * scale,
        y: y + (Math.random() - 0.5) * 30 * scale,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 18,
        maxLife: 0.55 + Math.random() * 0.65,
        sizeStartM: 95 * scale,
        sizeEndM: 340 * scale,
        minPx: 14,
        color: i < 7 ? 0xffe082 : i < 13 ? 0xff8a2b : 0xd9381e,
        alphaStart: 0.96,
        drag: 1.8,
        additive: true,
      });
    }

    // Thick smoke billows
    for (let i = 0; i < 20; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (25 + Math.random() * 120) * scale;
      this.spawn({
        kind: 'smoke',
        x: x + (Math.random() - 0.5) * 45 * scale,
        y: y + (Math.random() - 0.5) * 45 * scale,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 25,
        maxLife: 3.4 + Math.random() * 3.0,
        sizeStartM: 80 * scale,
        sizeEndM: 520 * scale,
        minPx: 10,
        maxPx: 260,
        color: i % 3 === 0 ? 0x3f4650 : 0x646b75,
        alphaStart: 0.72,
        drag: 1.25,
      });
    }

    // Sparks + burning debris arcs
    for (let i = 0; i < 34; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (120 + Math.random() * 420) * scale;
      this.spawn({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        maxLife: 0.75 + Math.random() * 1.15,
        sizeStartM: 18 * scale,
        sizeEndM: 6 * scale,
        minPx: 2.5,
        color: i % 2 === 0 ? 0xfff0aa : 0xff9f38,
        alphaStart: 1,
        drag: 0.8,
        gravityScale: 1.0,
        additive: true,
      });
    }
  }

  public update(dtS: number, camera: Camera, terrain: TerrainData, nightMode: boolean): void {
    const dt = Math.min(0.05, Math.max(0.001, dtS));
    const limit = Math.min(this.maxParticles, this.pool.length);
    this.activeLightGlows.length = 0;

    for (let i = 0; i < limit; i++) {
      const p = this.pool[i];
      const sp = this.sprites[i];
      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        sp.visible = false;
        continue;
      }

      // Wind drift for atmospheric smoke
      const wind = p.kind === 'smoke' || p.kind === 'dust' ? windSpeedMS(p.y) * 1.4 : 0;
      const damp = Math.exp(-p.drag * dt);
      p.vx = p.vx * damp;
      p.vy = p.vy * damp - WORLD.GRAVITY * p.gravityScale * dt;
      p.x += (p.vx + wind) * dt;
      p.y += p.vy * dt;
      p.rotation += p.rotSpeed * dt;

      const t = p.life / p.maxLife;
      const easeOut = 1 - (1 - t) * (1 - t);
      const sizeM = p.sizeStartM + (p.sizeEndM - p.sizeStartM) * easeOut;
      const px = Math.max(p.minPx, Math.min(p.maxPx, sizeM * camera.zoom));

      const s = camera.worldToScreen(p.x, p.y);
      if (s.sx < -px || s.sx > camera.viewportW + px || s.sy < -px || s.sy > camera.viewportH + px) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      sp.position.set(s.sx, s.sy);
      sp.width = px;
      sp.height = px;
      sp.rotation = p.rotation;
      sp.alpha = Math.max(0, p.alphaStart + (p.alphaEnd - p.alphaStart) * t);

      if (nightMode && (p.kind === 'flash' || p.kind === 'fire') && p.y < 14_000 && this.activeLightGlows.length < 18) {
        this.activeLightGlows.push({
          x: p.x,
          y: p.y,
          radiusM: Math.max(4_500, sizeM * 8),
          color: p.color,
          alpha: sp.alpha * 0.45,
        });
      }
    }

    // Update falling broken sprite pieces
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life += dt;
      const ground = sampleTerrainHeight(terrain, d.x);
      if (d.life >= d.maxLife || (!d.inSpace && d.y <= ground)) {
        d.sprite.destroy();
        this.debris.splice(i, 1);
        continue;
      }

      if (!d.inSpace) {
        const damp = Math.exp(-0.28 * dt);
        d.vx *= damp;
        d.vy = d.vy * damp - WORLD.GRAVITY * dt;
      } else {
        d.vy -= WORLD.GRAVITY * 0.2 * dt;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rotation += d.rotSpeed * dt;

      if (!d.inSpace) {
        d.smokeTimer += dt;
        if (d.smokeTimer > 0.1) {
          d.smokeTimer = 0;
          this.spawn({
            kind: 'smoke',
            x: d.x,
            y: d.y,
            maxLife: 1.5,
            sizeStartM: 12,
            sizeEndM: 68,
            minPx: 3,
            color: 0x3b424c,
            alphaStart: 0.55,
          });
        }
      }

      const s = camera.worldToScreen(d.x, d.y);
      const texW = Math.max(1, d.sprite.texture.width);
      const pxW = Math.max(4, d.scaleM * texW * camera.zoom);
      d.sprite.position.set(s.sx, s.sy);
      d.sprite.rotation = d.rotation;
      d.sprite.scale.set(pxW / texW, (pxW / texW) * d.baseScaleY);
      d.sprite.alpha = Math.max(0, 1 - d.life / d.maxLife);
    }
  }
}
