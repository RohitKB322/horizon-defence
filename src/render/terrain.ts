import { Container, Graphics } from 'pixi.js';
import { WORLD } from '../data/constants';
import { minVisibleAltitudeAt, sampleTerrainHeight, type TerrainData } from '../sim/terrain';
import type { SiteState } from '../sim/types';
import type { Camera } from './camera';

interface RadarCoverCurve {
  siteId: string;
  xs: Float32Array;
  minYs: Float32Array;
  rangeM: number;
}

export class TerrainRenderer {
  public readonly container = new Container();
  private readonly radarOverlay = new Graphics();
  private readonly farMountains = new Graphics();
  private readonly midMountains = new Graphics();
  private readonly foreground = new Graphics();
  private readonly detail = new Graphics();
  private readonly glowOverlay = new Graphics();

  private coverCurves: RadarCoverCurve[] = [];
  private showRadarCoverage = true;
  private night = false;

  constructor() {
    this.container.addChild(
      this.radarOverlay,
      this.farMountains,
      this.midMountains,
      this.foreground,
      this.detail,
      this.glowOverlay
    );
  }

  public setNightMode(night: boolean): void {
    this.night = night;
  }

  public setRadarCoverageVisible(visible: boolean): void {
    this.showRadarCoverage = visible;
  }

  /** Precomputes terrain-masked radar horizon curves once per world seed. */
  public bakeRadarCoverage(terrain: TerrainData, sites: SiteState[]): void {
    this.coverCurves = [];
    const sampleStep = 10_000;
    const n = Math.floor(WORLD.WIDTH_M / sampleStep) + 1;

    for (const site of sites) {
      if (!site.hasRadar) continue;
      const xs = new Float32Array(n);
      const minYs = new Float32Array(n);
      const ry = site.y + site.mastHeightM;
      for (let i = 0; i < n; i++) {
        const wx = i * sampleStep;
        xs[i] = wx;
        minYs[i] = minVisibleAltitudeAt(terrain, site.x, ry, wx);
      }
      this.coverCurves.push({
        siteId: site.id,
        xs,
        minYs,
        rangeM: site.radarRangeM,
      });
    }
  }

  public render(
    camera: Camera,
    terrain: TerrainData,
    sites: SiteState[],
    lightGlows: Array<{ x: number; y: number; radiusM: number; color: number; alpha: number }>
  ): void {
    const w = camera.viewportW;
    const h = camera.viewportH;
    const b = camera.getVisibleBounds();

    // 1. Toggleable radar coverage & terrain-shadow overlay
    const rg = this.radarOverlay;
    rg.clear();
    if (this.showRadarCoverage) {
      for (const site of sites) {
        if (!site.hasRadar || !site.radarOn || site.destroyed) continue;
        const curve = this.coverCurves.find((c) => c.siteId === site.id);
        if (!curve) continue;
        const isEW = site.radarKind === 'surveillance';
        const isLow = site.radarKind === 'low_level';
        const fillCol = isEW ? 0x22d3ee : isLow ? 0x34d399 : 0x38bdf8;
        const fillAlpha = isEW ? 0.045 : isLow ? 0.055 : 0.032;

        // Draw upper visible dome bounded below by terrain shadow horizon curve
        const rx = site.x;
        const ry = site.y + site.mastHeightM;
        const maxR = site.radarRangeM;

        const ptsTop: Array<{ sx: number; sy: number }> = [];
        const ptsBot: Array<{ sx: number; sy: number }> = [];
        for (let i = 0; i < curve.xs.length; i++) {
          const wx = curve.xs[i];
          const dx = wx - rx;
          if (Math.abs(dx) > maxR) continue;
          const domeY = Math.min(WORLD.HEIGHT_M, ry + Math.sqrt(Math.max(0, maxR * maxR - dx * dx)));
          const minY = Math.min(domeY, curve.minYs[i]);
          ptsTop.push(camera.worldToScreen(wx, domeY));
          ptsBot.push(camera.worldToScreen(wx, minY));
        }

        if (ptsTop.length >= 2) {
          rg.moveTo(ptsTop[0].sx, ptsTop[0].sy);
          for (let i = 1; i < ptsTop.length; i++) rg.lineTo(ptsTop[i].sx, ptsTop[i].sy);
          for (let i = ptsBot.length - 1; i >= 0; i--) rg.lineTo(ptsBot[i].sx, ptsBot[i].sy);
          rg.closePath().fill({ color: fillCol, alpha: fillAlpha });

          // Highlight terrain shadow boundary line crisply
          rg.moveTo(ptsBot[0].sx, ptsBot[0].sy);
          for (let i = 1; i < ptsBot.length; i++) rg.lineTo(ptsBot[i].sx, ptsBot[i].sy);
          rg.stroke({ color: fillCol, width: 1.2, alpha: isLow ? 0.35 : 0.22 });

          // Top range arc
          rg.moveTo(ptsTop[0].sx, ptsTop[0].sy);
          for (let i = 1; i < ptsTop.length; i++) rg.lineTo(ptsTop[i].sx, ptsTop[i].sy);
          rg.stroke({ color: fillCol, width: 1, alpha: isEW ? 0.26 : 0.14 });
        }
      }
    }

    // Safe screen Y clamp so WebGL never tries to rasterize giant offscreen polygons at high zoom
    const clampY = (y: number) => Math.max(-240, Math.min(h + 240, y));
    const xStart = Math.max(0, Math.floor(b.minX / 2000) * 2000 - 4000);
    const xEnd = Math.min(WORLD.WIDTH_M, Math.ceil(b.maxX / 2000) * 2000 + 4000);
    const step = camera.zoom < 0.008 ? 4000 : camera.zoom < 0.03 ? 2000 : 1000;

    // 2. Far parallax mountains (skip gracefully when zoomed super close on high-altitude sky)
    const fm = this.farMountains;
    fm.clear();
    const mm = this.midMountains;
    mm.clear();
    const fg = this.foreground;
    const dg = this.detail;
    fg.clear();
    dg.clear();

    const groundMaxSy = camera.worldToScreen(camera.x, 4_500).sy;
    if (groundMaxSy > h + 240) {
      // Camera is high above all mountains — skip ground polygon drawing completely!
      this.glowOverlay.clear();
      return;
    }

    fm.moveTo(camera.worldToScreen(xStart, 0).sx, h + 20);
    for (let wx = xStart; wx <= xEnd; wx += step) {
      const sampleX = Math.max(0, Math.min(WORLD.WIDTH_M, wx * 0.92 + 24_000));
      const wy = sampleTerrainHeight(terrain, sampleX) * 1.45 + 650;
      const s = camera.worldToScreen(wx, wy);
      fm.lineTo(s.sx, clampY(s.sy));
    }
    fm.lineTo(camera.worldToScreen(xEnd, 0).sx, h + 20).closePath();
    fm.fill({ color: this.night ? 0x0f1c2e : 0x6285a3, alpha: this.night ? 0.65 : 0.45 });

    // 3. Mid parallax hills
    mm.moveTo(camera.worldToScreen(xStart, 0).sx, h + 20);
    for (let wx = xStart; wx <= xEnd; wx += step) {
      const sampleX = Math.max(0, Math.min(WORLD.WIDTH_M, wx * 0.96 + 11_000));
      const wy = sampleTerrainHeight(terrain, sampleX) * 1.18 + 180;
      const s = camera.worldToScreen(wx, wy);
      mm.lineTo(s.sx, clampY(s.sy));
    }
    mm.lineTo(camera.worldToScreen(xEnd, 0).sx, h + 20).closePath();
    mm.fill({ color: this.night ? 0x111f30 : 0x456578, alpha: 0.72 });

    // 4. Actual playable terrain heightmap
    const firstPt = camera.worldToScreen(xStart, sampleTerrainHeight(terrain, xStart));
    fg.moveTo(firstPt.sx, h + 24);
    fg.lineTo(firstPt.sx, clampY(firstPt.sy));

    for (let wx = xStart + step; wx <= xEnd; wx += step) {
      const wy = sampleTerrainHeight(terrain, wx);
      const s = camera.worldToScreen(wx, wy);
      fg.lineTo(s.sx, clampY(s.sy));
    }
    fg.lineTo(camera.worldToScreen(xEnd, 0).sx, h + 24).closePath();
    fg.fill({ color: this.night ? 0x0c141e : 0x2f3e34, alpha: 1 });

    // Top ridge rim highlight (rock/grass/snowline)
    for (let wx = xStart; wx < xEnd; wx += step) {
      const h0 = sampleTerrainHeight(terrain, wx);
      const h1 = sampleTerrainHeight(terrain, wx + step);
      const s0 = camera.worldToScreen(wx, h0);
      const s1 = camera.worldToScreen(wx + step, h1);
      if (s0.sy > h + 40 && s1.sy > h + 40) continue;
      if (s0.sy < -40 && s1.sy < -40) continue;
      const avgH = (h0 + h1) * 0.5;
      const slope = (h1 - h0) / step;

      let rimColor: number;
      if (avgH > 2_250) {
        rimColor = this.night ? 0x475569 : slope > 0 ? 0xe2e8f0 : 0x94a3b8;
      } else if (avgH > 1_100) {
        rimColor = this.night ? 0x1e293b : slope > 0 ? 0x7b7869 : 0x51534a;
      } else if (wx < 22_000) {
        rimColor = this.night ? 0x0e3a5c : 0x38bdf8;
      } else {
        rimColor = this.night ? 0x1b2b27 : slope > 0 ? 0x5e784d : 0x3d5135;
      }
      dg.moveTo(s0.sx, clampY(s0.sy)).lineTo(s1.sx, clampY(s1.sy)).stroke({
        color: rimColor,
        width: Math.max(2, Math.min(4, avgH > 2000 ? 3.5 : 2.5)),
        alpha: 0.9,
      });
    }

    // Coastal sea surface glint near Westport (x < 22 km)
    const sea0 = camera.worldToScreen(0, 65);
    const sea1 = camera.worldToScreen(22_000, 65);
    if (sea1.sx > 0 && sea0.sx < w && sea0.sy < h + 20) {
      dg.rect(Math.max(0, sea0.sx), clampY(sea0.sy), Math.max(0, sea1.sx - Math.max(0, sea0.sx)), Math.min(h + 20, Math.max(6, h - sea0.sy))).fill({
        color: this.night ? 0x082038 : 0x1e6091,
        alpha: 0.85,
      });
    }

    // 5. Night-mode dynamic exhaust & detonation glow lighting the terrain!
    const gl = this.glowOverlay;
    gl.clear();
    if (this.night && lightGlows.length > 0) {
      for (const lg of lightGlows) {
        const gY = sampleTerrainHeight(terrain, lg.x);
        const s = camera.worldToScreen(lg.x, gY);
        const pxR = Math.max(20, Math.min(280, lg.radiusM * camera.zoom));
        gl.ellipse(s.sx, s.sy, pxR, pxR * 0.24).fill({
          color: lg.color,
          alpha: Math.min(0.42, lg.alpha),
        });
      }
    }
  }
}
