import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { WORLD } from '../data/constants';
import { SeededRng } from '../sim/rng';
import type { Camera } from './camera';

interface Cloud {
  xM: number;
  altM: number;
  widthM: number;
  heightM: number;
  speedMS: number;
  alpha: number;
}

function makeCloudTexture(): Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  const puffs = [
    [0.24, 0.62, 0.22],
    [0.39, 0.48, 0.26],
    [0.54, 0.44, 0.3],
    [0.69, 0.52, 0.25],
    [0.8, 0.64, 0.19],
    [0.48, 0.65, 0.25],
  ];
  for (const [px, py, pr] of puffs) {
    const cx = px * c.width;
    const cy = py * c.height;
    const r = pr * c.height * 1.65;
    const g = ctx.createRadialGradient(cx, cy - r * 0.22, r * 0.08, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.55, 'rgba(232,240,248,0.22)');
    g.addColorStop(1, 'rgba(220,232,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.15, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

function makeViewportSkyTexture(topHex: string, midHex: string, botHex: string): Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, topHex);
  grad.addColorStop(0.52, midHex);
  grad.addColorStop(1, botHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 256);
  return Texture.from(c);
}

/**
 * Clean, glitch-free, viewport-locked atmospheric sky background.
 * Never stretches a sprite across 600,000+ pixels, eliminating WebGL precision glitches.
 * Gently darkens sky hues as camera climbs to high altitude (smooth & calm, no chaotic layers).
 */
export class SkyBackground {
  public readonly container = new Container();
  private readonly skySprite: Sprite;
  private readonly texDayLow: Texture;
  private readonly texDayHigh: Texture;
  private readonly texNightLow: Texture;
  private readonly texNightHigh: Texture;
  private readonly skyHighOverlay: Sprite;
  private readonly groundFill = new Graphics();
  private readonly cloudLayer = new Container();
  private readonly cloudSprites: Sprite[] = [];
  private readonly clouds: Cloud[] = [];
  private readonly cloudTex: Texture;
  private night = false;

  constructor(seed: number) {
    // Crisp, calm, realistic daylight & night palettes (no harsh bands, no space clutter!)
    this.texDayLow = makeViewportSkyTexture('#2f649c', '#69a2d2', '#c8e0f2');
    this.texDayHigh = makeViewportSkyTexture('#102642', '#265380', '#6d9ec8');
    this.texNightLow = makeViewportSkyTexture('#091322', '#122238', '#1f3652');
    this.texNightHigh = makeViewportSkyTexture('#050a14', '#0c182a', '#162840');

    this.skySprite = new Sprite(this.texDayLow);
    this.skyHighOverlay = new Sprite(this.texDayHigh);
    this.skyHighOverlay.alpha = 0;

    this.cloudTex = makeCloudTexture();
    const rng = new SeededRng(seed ^ 0x4b12d);
    for (let i = 0; i < 34; i++) {
      const cl: Cloud = {
        xM: rng.range(-10_000, WORLD.WIDTH_M + 10_000),
        altM: rng.range(2_400, 11_500),
        widthM: rng.range(16_000, 38_000),
        heightM: rng.range(1_400, 3_200),
        speedMS: rng.range(5, 14),
        alpha: rng.range(0.22, 0.44),
      };
      this.clouds.push(cl);
      const sp = new Sprite(this.cloudTex);
      sp.anchor.set(0.5);
      this.cloudLayer.addChild(sp);
      this.cloudSprites.push(sp);
    }

    this.container.addChild(
      this.skySprite,
      this.skyHighOverlay,
      this.groundFill,
      this.cloudLayer
    );
  }

  public setNightMode(night: boolean): void {
    this.night = night;
    this.skySprite.texture = night ? this.texNightLow : this.texDayLow;
    this.skyHighOverlay.texture = night ? this.texNightHigh : this.texDayHigh;
  }

  public render(dtS: number, camera: Camera): void {
    const w = camera.viewportW;
    const h = camera.viewportH;

    // Sky always fills exact viewport pixels (zero stretching, zero flicker!)
    this.skySprite.position.set(0, 0);
    this.skySprite.width = w;
    this.skySprite.height = h;
    this.skyHighOverlay.position.set(0, 0);
    this.skyHighOverlay.width = w;
    this.skyHighOverlay.height = h;

    // Very gentle altitude mood shift (0 = ground/low sky, 1 = high altitude)
    const altBlend = Math.max(0, Math.min(1, (camera.y - 12_000) / 85_000));
    this.skyHighOverlay.alpha = altBlend * 0.85;

    // Calm solid ground base below y=0 (clamped safely to viewport)
    const horizonSy = camera.worldToScreen(camera.x, 0).sy;
    const gf = this.groundFill;
    gf.clear();
    if (horizonSy < h) {
      const topY = Math.max(-4, horizonSy);
      gf.rect(0, topY, w, h - topY + 6).fill({
        color: this.night ? 0x09111c : 0x263532,
      });
    }

    // Soft slow-drifting clouds; gently fade out if zoomed super close so they never blot out sprites
    const cloudZoomFade = camera.zoom > 0.35 ? Math.max(0, 1 - (camera.zoom - 0.35) / 0.45) : 1;
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const sp = this.cloudSprites[i];
      cl.xM += cl.speedMS * dtS * 10;
      if (cl.xM > WORLD.WIDTH_M + 30_000) cl.xM = -30_000;

      if (cloudZoomFade <= 0.02) {
        sp.visible = false;
        continue;
      }

      const s = camera.worldToScreen(cl.xM, cl.altM);
      const pw = Math.min(w * 0.9, Math.max(20, cl.widthM * camera.zoom));
      const ph = Math.min(h * 0.45, Math.max(8, cl.heightM * camera.zoom));
      if (s.sx + pw < 0 || s.sx - pw > w || s.sy + ph < 0 || s.sy - ph > h) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      sp.position.set(s.sx, s.sy);
      sp.width = pw;
      sp.height = ph;
      sp.alpha = (this.night ? cl.alpha * 0.22 : cl.alpha) * cloudZoomFade;
      sp.tint = this.night ? 0x3b4f6e : 0xffffff;
    }
  }
}
