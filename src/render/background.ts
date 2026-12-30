import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { WORLD } from '../data/constants';
import { SeededRng } from '../sim/rng';
import type { Camera } from './camera';

interface Star {
  xFrac: number; // world-anchored horizontally
  altM: number;
  size: number;
  twinklePhase: number;
  twinkleSpeed: number;
  brightness: number;
}

interface Cloud {
  xM: number;
  altM: number;
  widthM: number;
  heightM: number;
  speedMS: number;
  alpha: number;
  highCirrus: boolean;
}

function makeSkyGradientTexture(night: boolean): Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, c.height);

  // Top of canvas = 150 km (Space), Bottom = 0 km (Sea level)
  if (!night) {
    grad.addColorStop(0.0, '#02040a'); // 150 km - deep space
    grad.addColorStop(0.28, '#040812'); // 108 km
    grad.addColorStop(0.43, '#081226'); // 85 km - edge of space
    grad.addColorStop(0.62, '#102448'); // 57 km - mesosphere
    grad.addColorStop(0.76, '#1a4278'); // 36 km - stratosphere
    grad.addColorStop(0.87, '#2d6fa8'); // 19 km
    grad.addColorStop(0.92, '#4f93cb'); // 12 km - tropopause
    grad.addColorStop(0.97, '#88bce2'); // 4.5 km
    grad.addColorStop(1.0, '#bfd9ec'); // 0 km - warm hazy horizon
  } else {
    grad.addColorStop(0.0, '#010205');
    grad.addColorStop(0.32, '#02040a');
    grad.addColorStop(0.55, '#040914');
    grad.addColorStop(0.75, '#071225');
    grad.addColorStop(0.88, '#0c1c36');
    grad.addColorStop(0.95, '#122645');
    grad.addColorStop(1.0, '#1e324d');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);
  return Texture.from(c);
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
    g.addColorStop(0, 'rgba(255,255,255,0.68)');
    g.addColorStop(0.55, 'rgba(232,240,248,0.28)');
    g.addColorStop(1, 'rgba(220,232,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.15, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

export class SkyBackground {
  public readonly container = new Container();
  private readonly skySprite: Sprite;
  private readonly texDay: Texture;
  private readonly texNight: Texture;
  private readonly starsGraphics = new Graphics();
  private readonly limbGraphics = new Graphics();
  private readonly gridGraphics = new Graphics();
  private readonly cloudLayer = new Container();
  private readonly cloudSprites: Sprite[] = [];
  private readonly clouds: Cloud[] = [];
  private readonly stars: Star[] = [];
  private readonly cloudTex: Texture;
  private night = false;
  private animTime = 0;

  constructor(seed: number) {
    this.texDay = makeSkyGradientTexture(false);
    this.texNight = makeSkyGradientTexture(true);
    this.skySprite = new Sprite(this.texDay);
    this.cloudTex = makeCloudTexture();

    const rng = new SeededRng(seed ^ 0x4b12d);
    for (let i = 0; i < 360; i++) {
      this.stars.push({
        xFrac: rng.next(),
        altM: rng.range(36_000, WORLD.HEIGHT_M + 18_000),
        size: rng.range(0.7, 2.0),
        twinklePhase: rng.range(0, Math.PI * 2),
        twinkleSpeed: rng.range(1.0, 3.2),
        brightness: rng.range(0.35, 1.0),
      });
    }

    for (let i = 0; i < 54; i++) {
      const high = i > 34;
      const cl: Cloud = {
        xM: rng.range(-15_000, WORLD.WIDTH_M + 15_000),
        altM: high ? rng.range(11_500, 17_500) : rng.range(1_800, 8_200),
        widthM: high ? rng.range(26_000, 62_000) : rng.range(12_000, 34_000),
        heightM: high ? rng.range(1_100, 2_200) : rng.range(1_400, 3_600),
        speedMS: high ? rng.range(18, 34) : rng.range(6, 16),
        alpha: high ? rng.range(0.16, 0.3) : rng.range(0.28, 0.56),
        highCirrus: high,
      };
      this.clouds.push(cl);
      const sp = new Sprite(this.cloudTex);
      sp.anchor.set(0.5);
      this.cloudLayer.addChild(sp);
      this.cloudSprites.push(sp);
    }

    this.container.addChild(
      this.skySprite,
      this.starsGraphics,
      this.limbGraphics,
      this.gridGraphics,
      this.cloudLayer
    );
  }

  public setNightMode(night: boolean): void {
    this.night = night;
    this.skySprite.texture = night ? this.texNight : this.texDay;
  }

  public render(dtS: number, camera: Camera): void {
    this.animTime += dtS;
    const w = camera.viewportW;
    const h = camera.viewportH;

    // Position sky gradient sprite precisely in world altitude space (0..150 km)
    const topScreen = camera.worldToScreen(camera.x, WORLD.HEIGHT_M).sy;
    const botScreen = camera.worldToScreen(camera.x, 0).sy;
    const spanPx = Math.max(10, botScreen - topScreen);
    this.skySprite.position.set(0, topScreen);
    this.skySprite.width = w;
    this.skySprite.height = spanPx;

    // Fill space above topScreen / ground below botScreen cleanly
    const lg = this.limbGraphics;
    lg.clear();
    if (topScreen > 0) {
      lg.rect(0, 0, w, topScreen + 2).fill({ color: this.night ? 0x010205 : 0x02040a });
    }
    if (botScreen < h) {
      lg.rect(0, botScreen - 2, w, h - botScreen + 4).fill({ color: this.night ? 0x091321 : 0x1e384b });
    }

    // Subtle atmospheric layer lines + curved Earth limb glow when zoomed out or high altitude
    const b = camera.getVisibleBounds();
    const gg = this.gridGraphics;
    gg.clear();

    // Vertical range grid every 50 km (or 100 km when wide)
    const rangeStep = camera.zoom < 0.004 ? 100_000 : camera.zoom < 0.015 ? 50_000 : 10_000;
    const startX = Math.max(0, Math.floor(b.minX / rangeStep) * rangeStep);
    for (let wx = startX; wx <= Math.min(WORLD.WIDTH_M, b.maxX); wx += rangeStep) {
      const sx = camera.worldToScreen(wx, 0).sx;
      gg.moveTo(sx, 0).lineTo(sx, h).stroke({
        color: this.night ? 0x38bdf8 : 0xe0f2fe,
        width: 1,
        alpha: this.night ? 0.06 : 0.08,
      });
    }

    // Atmospheric boundary lines (12 km, 50 km, 85 km) very subtle
    for (const alt of [WORLD.STRATOSPHERE_ALT_M, WORLD.MESOSPHERE_ALT_M, WORLD.SPACE_ALT_M]) {
      const sy = camera.worldToScreen(camera.x, alt).sy;
      if (sy < -4 || sy > h + 4) continue;
      gg.moveTo(0, sy).lineTo(w, sy).stroke({
        color: alt === WORLD.SPACE_ALT_M ? 0x93c5fd : 0xcbd5e1,
        width: 1,
        alpha: alt === WORLD.SPACE_ALT_M ? 0.16 : 0.08,
      });
    }

    // Curved Earth limb glow along atmospheric horizon when viewing high altitude / overview
    if (b.maxY > 45_000) {
      const limbAlpha = Math.min(0.65, (b.maxY - 45_000) / 85_000);
      const centerSx = w * 0.5;
      const limbTopY = camera.worldToScreen(camera.x, 12_000).sy;
      const curveR = Math.max(w * 2.2, 2200);
      // Soft blue atmospheric limb halo
      lg.circle(centerSx, limbTopY + curveR, curveR + 14).stroke({
        color: 0x38bdf8,
        width: 24,
        alpha: limbAlpha * (this.night ? 0.16 : 0.24),
      });
      lg.circle(centerSx, limbTopY + curveR, curveR + 2).stroke({
        color: 0x7dd3fc,
        width: 4,
        alpha: limbAlpha * (this.night ? 0.28 : 0.36),
      });
    }

    // Twinkling stars (visible above 30 km, or all sky in night mode)
    const sg = this.starsGraphics;
    sg.clear();
    const minStarAlt = this.night ? 4_000 : 34_000;
    if (b.maxY > minStarAlt) {
      for (const st of this.stars) {
        if (st.altM < minStarAlt || st.altM > b.maxY + 10_000 || st.altM < b.minY - 5_000) continue;
        const altFade = Math.min(1, (st.altM - minStarAlt) / 36_000);
        const sx = (st.xFrac * WORLD.WIDTH_M - camera.x * 0.18 + WORLD.WIDTH_M) % WORLD.WIDTH_M;
        const screenX = (sx / WORLD.WIDTH_M) * w;
        const screenY = camera.worldToScreen(camera.x, st.altM).sy;
        if (screenY < -4 || screenY > h + 4) continue;
        const twinkle = 0.65 + 0.35 * Math.sin(this.animTime * st.twinkleSpeed + st.twinklePhase);
        sg.circle(screenX, screenY, st.size).fill({
          color: st.brightness > 0.8 ? 0xeef6ff : 0xcbd5e1,
          alpha: altFade * st.brightness * twinkle * 0.9,
        });
      }
    }

    // Parallax drifting clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const sp = this.cloudSprites[i];
      cl.xM += cl.speedMS * dtS * 12; // visible gentle drift at theatre scale
      if (cl.xM > WORLD.WIDTH_M + 35_000) cl.xM = -35_000;

      const s = camera.worldToScreen(cl.xM, cl.altM);
      const pw = Math.max(18, cl.widthM * camera.zoom);
      const ph = Math.max(7, cl.heightM * camera.zoom);
      if (s.sx + pw < 0 || s.sx - pw > w || s.sy + ph < 0 || s.sy - ph > h) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      sp.position.set(s.sx, s.sy);
      sp.width = pw;
      sp.height = ph;
      sp.alpha = this.night ? cl.alpha * 0.24 : cl.alpha;
      sp.tint = this.night ? 0x3b4f6e : cl.highCirrus ? 0xe2f1fc : 0xffffff;
    }
  }
}
