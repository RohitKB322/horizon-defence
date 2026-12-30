import { Application, Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import { CAMERA_CFG, QUALITY_BUDGETS, WORLD, type QualityLevel } from '../data/constants';
import { INTERCEPTORS } from '../data/interceptors';
import { THREATS } from '../data/threats';
import type { InterceptorEntity, PredictionResult, SiteState, ThreatEntity } from '../sim/types';
import type { SimWorld } from '../sim/world';
import { SkyBackground } from './background';
import { Camera, idealZoomForLength, visualSpriteScaleMeters, type CameraTarget } from './camera';
import { ParticleSystem } from './particles';
import { generateBreakupPieces, SpriteLibrary } from './sprites';
import { TerrainRenderer } from './terrain';
import { TrailSystem } from './trails';

export interface SelectionState {
  selectedThreatId: string | null;
  selectedInterceptorId: string | null;
  activePrediction: PredictionResult | null;
  showDebugUndetected: boolean;
}

export class GameRenderer {
  public app: Application;
  public readonly camera = new Camera();
  public readonly sprites = new SpriteLibrary();

  private readonly worldContainer = new Container();
  private readonly background: SkyBackground;
  private readonly terrain: TerrainRenderer;
  private readonly trails = new TrailSystem();
  private readonly siteLayer = new Container();
  private readonly entityLayer = new Container();
  private readonly tacticalGraphics = new Graphics();
  private readonly labelLayer = new Container();
  private readonly particles: ParticleSystem;

  private entitySprites = new Map<string, Sprite>();
  private siteSprites = new Map<string, Sprite>();
  private siteLabels = new Map<string, Text>();
  private rotorGraphics = new Graphics();
  private siteStructureGraphics = new Graphics();
  private night = false;
  private animTime = 0;

  private constructor(app: Application, seed: number, quality: QualityLevel) {
    this.app = app;
    this.background = new SkyBackground(seed);
    this.terrain = new TerrainRenderer();
    this.particles = new ParticleSystem(quality);
    this.trails.setMaxPoints(QUALITY_BUDGETS[quality].maxTrailPoints);

    this.siteLayer.addChild(this.siteStructureGraphics);
    this.worldContainer.addChild(
      this.background.container,
      this.terrain.container,
      this.siteLayer,
      this.trails.graphics,
      this.tacticalGraphics,
      this.entityLayer,
      this.rotorGraphics,
      this.particles.container,
      this.labelLayer
    );
    this.app.stage.addChild(this.worldContainer);
  }

  public static async create(
    mountEl: HTMLElement,
    seed: number,
    quality: QualityLevel
  ): Promise<GameRenderer> {
    const app = new Application();
    await app.init({
      backgroundAlpha: 1,
      backgroundColor: 0x02040a,
      antialias: quality !== 'low',
      resolution: Math.min(window.devicePixelRatio || 1, QUALITY_BUDGETS[quality].dprCap),
      autoDensity: true,
      resizeTo: mountEl,
      preference: 'webgl',
    });
    mountEl.appendChild(app.canvas);
    app.canvas.style.touchAction = 'none';
    app.canvas.style.display = 'block';

    const renderer = new GameRenderer(app, seed, quality);
    await renderer.sprites.loadAll();
    renderer.camera.setViewport(app.screen.width, app.screen.height);
    renderer.camera.setOverview();
    return renderer;
  }

  public resize(): void {
    this.camera.setViewport(this.app.screen.width, this.app.screen.height);
  }

  public setNightMode(night: boolean): void {
    this.night = night;
    this.background.setNightMode(night);
    this.terrain.setNightMode(night);
  }

  public setRadarCoverageVisible(visible: boolean): void {
    this.terrain.setRadarCoverageVisible(visible);
  }

  public setQuality(quality: QualityLevel): void {
    this.particles.setQuality(quality);
    this.trails.setMaxPoints(QUALITY_BUDGETS[quality].maxTrailPoints);
  }

  public bindWorld(world: SimWorld): void {
    this.particles.clear();
    this.trails.clear();
    this.terrain.bakeRadarCoverage(world.terrain, world.sites);

    for (const sp of this.entitySprites.values()) sp.destroy();
    this.entitySprites.clear();
    for (const sp of this.siteSprites.values()) sp.destroy();
    this.siteSprites.clear();
    for (const lbl of this.siteLabels.values()) lbl.destroy();
    this.siteLabels.clear();

    const style = new TextStyle({
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: 10,
      fontWeight: '600',
      fill: 0xdbeafe,
      letterSpacing: 0.4,
      dropShadow: {
        color: 0x000000,
        alpha: 0.85,
        distance: 1,
        blur: 2,
      },
    });

    for (const site of world.sites) {
      const lbl = new Text({ text: site.name.toUpperCase(), style });
      lbl.anchor.set(0.5, 0);
      this.labelLayer.addChild(lbl);
      this.siteLabels.set(site.id, lbl);

      if (site.spriteKey) {
        const asset = this.sprites.get('launchers', site.spriteKey);
        if (asset) {
          const sp = new Sprite(asset.texture);
          sp.anchor.set(asset.pivotXNorm, 0.9);
          this.siteLayer.addChild(sp);
          this.siteSprites.set(site.id, sp);
        }
      }
    }
  }

  public consumeSimEvents(world: SimWorld, audioCb?: (ev: any) => void): void {
    const events = world.drainEvents();
    for (const ev of events) {
      if (ev.type === 'launch') {
        this.particles.emitLaunch(ev.x, ev.y, ev.launchStyle);
        this.camera.addShake(CAMERA_CFG.SHAKE_LAUNCH);
      } else if (ev.type === 'motorIgnite') {
        this.particles.emitMotorIgnite(ev.x, ev.y, ev.heading);
      } else if (ev.type === 'boosterSep') {
        this.particles.emitMotorIgnite(ev.x, ev.y, ev.heading);
        this.particles.spawn({
          kind: 'debris',
          x: ev.x,
          y: ev.y,
          vx: ev.vx,
          vy: ev.vy,
          maxLife: 4.5,
          sizeStartM: 40,
          sizeEndM: 22,
          minPx: 4,
          color: 0xcbd5e1,
          alphaStart: 0.9,
          gravityScale: 1.0,
        });
      } else if (ev.type === 'countermeasure') {
        this.particles.emitCountermeasure(ev.x, ev.y, ev.vx, ev.vy);
      } else if (ev.type === 'detonate') {
        this.particles.emitExplosion(ev.x, ev.y, ev.radiusM, ev.altM);
        this.camera.addShake(ev.hitKind === 'kill' ? CAMERA_CFG.SHAKE_DETONATE : CAMERA_CFG.SHAKE_LAUNCH);

        // Hold camera smoothly on explosion & breakup if we were following this interceptor or target!
        const isFollowedInterceptor = this.camera.followEntityId === ev.entityId;
        const isFollowedTarget = Boolean(ev.targetId && this.camera.followEntityId === ev.targetId);
        const isDirectorTarget = Boolean(
          this.camera.director &&
            (this.camera.director.interceptorId === ev.entityId || this.camera.director.targetId === ev.targetId)
        );
        if (isFollowedInterceptor || isFollowedTarget || isDirectorTarget) {
          const label =
            ev.hitKind === 'kill' ? 'DIRECT HIT — SPLASH' :
            ev.hitKind === 'damage' ? 'TARGET DAMAGED' :
            ev.hitKind === 'selfDestruct' ? 'SELF DESTRUCT' :
            'IMPACT';
          this.camera.holdImpact(
            ev.x,
            ev.y,
            ev.targetVx ?? 0,
            ev.targetVy ?? 0,
            label
          );
        }

        // Spawn realistic jagged broken sprite pieces on hit!
        if ((ev.hitKind === 'kill' || ev.hitKind === 'damage') && ev.targetCategory) {
          const asset = this.sprites.get(ev.targetCategory, ev.targetSpriteKey);
          if (asset) {
            const pieces = generateBreakupPieces(asset, Math.round(ev.x + ev.y));
            const inSpace = ev.altM >= WORLD.SPACE_ALT_M;
            const takeCount = ev.hitKind === 'kill' ? pieces.length : Math.min(2, pieces.length);
            const visualLen = visualSpriteScaleMeters(ev.targetLengthM ?? asset.lengthM, this.camera.zoom);
            const visualScaleToM = visualLen / asset.visibleSpanX;
            for (let i = 0; i < takeCount; i++) {
              const p = pieces[i];
              const burst = inSpace ? 320 : 120;
              this.particles.addSpriteDebris(
                p.texture,
                ev.x + p.localOffsetX * visualScaleToM,
                ev.y - p.localOffsetY * visualScaleToM,
                (ev.targetVx ?? 0) + p.seedDirX * (burst + Math.random() * 140),
                (ev.targetVy ?? 0) - p.seedDirY * (burst + Math.random() * 140) + (inSpace ? 0 : 40),
                ev.targetHeading ?? 0,
                visualScaleToM,
                ev.targetRoll ?? 1,
                inSpace
              );
            }
          }
        }
      }

      if (audioCb) audioCb(ev);
    }
  }

  public getFollowTarget(world: SimWorld): CameraTarget | null {
    if (this.camera.mode === 'IMPACT_HOLD') return null;
    if (this.camera.mode === 'FREE' || !this.camera.followEntityId) return null;

    if (this.camera.followEntityKind === 'interceptor') {
      const m = world.interceptors.find((i) => i.id === this.camera.followEntityId && i.alive);
      if (!m) {
        // Keep holding gracefully instead of snapping away immediately
        this.camera.holdImpact(this.camera.x, this.camera.y, 0, -10, 'TRACK LOST');
        return null;
      }
      const spec = INTERCEPTORS[m.specId];
      const thr = world.threats.find((t) => t.id === m.targetId && t.alive);
      return {
        x: m.x,
        y: m.y,
        vx: m.vx,
        vy: m.vy,
        desiredZoom: idealZoomForLength(spec.lengthM, 95),
        secondaryX: thr?.x,
        secondaryY: thr?.y,
      };
    } else {
      const t = world.threats.find((x) => x.id === this.camera.followEntityId && x.alive);
      if (!t) {
        this.camera.holdImpact(this.camera.x, this.camera.y, 0, -15, 'TARGET LOST');
        return null;
      }
      return {
        x: t.x,
        y: t.y,
        vx: t.vx,
        vy: t.vy,
        desiredZoom: idealZoomForLength(t.lengthM, 145),
      };
    }
  }

  public render(
    dtS: number,
    world: SimWorld,
    alpha: number,
    selection: SelectionState,
    simActive: boolean
  ): void {
    this.animTime += dtS;
    const followTarget = this.getFollowTarget(world);
    this.camera.update(dtS, followTarget);

    // 1. Background sky, stars, Earth limb, clouds
    this.background.render(simActive ? dtS : dtS * 0.25, this.camera);

    // 2. Terrain + radar coverage shadows + night-mode terrain glow
    this.terrain.render(this.camera, world.terrain, world.sites, this.particles.activeLightGlows);

    // 3. Draw friendly sites (structures + real launcher sprites!)
    this.renderSites(world.sites);

    // 4. Emit live trails & exhaust particles while sim runs
    const tg = this.tacticalGraphics;
    tg.clear();
    this.rotorGraphics.clear();

    // Predicted trajectory & intercept reticle for selected track
    if (selection.activePrediction && selection.activePrediction.trajectory.length >= 2) {
      const pred = selection.activePrediction;
      const color = pred.status === 'GOOD SHOT' ? 0x34d399 : pred.status === 'MARGINAL' ? 0xfbbf24 : 0x94a3b8;
      for (let i = 1; i < pred.trajectory.length; i++) {
        const a = this.camera.worldToScreen(pred.trajectory[i - 1].x, pred.trajectory[i - 1].y);
        const b = this.camera.worldToScreen(pred.trajectory[i].x, pred.trajectory[i].y);
        if (i % 2 === 1) {
          tg.moveTo(a.sx, a.sy).lineTo(b.sx, b.sy).stroke({ color, width: 1.8, alpha: 0.72 });
        }
      }
      if (pred.interceptPoint) {
        const ip = this.camera.worldToScreen(pred.interceptPoint.x, pred.interceptPoint.y);
        tg.moveTo(ip.sx, ip.sy - 11)
          .lineTo(ip.sx + 11, ip.sy)
          .lineTo(ip.sx, ip.sy + 11)
          .lineTo(ip.sx - 11, ip.sy)
          .closePath()
          .stroke({ color, width: 2, alpha: 0.92 });
        tg.circle(ip.sx, ip.sy, 3).fill({ color, alpha: 0.95 });
      }
    }

    const seenIds = new Set<string>();

    // 5. Render visible threats (radar-gated unless debug enabled!)
    for (const t of world.threats) {
      if (!t.alive) continue;
      const tr = t.track;
      const isDetected = tr.state === 'PLOT' || tr.state === 'TRACKED' || tr.state === 'IDENTIFIED';
      const isLost = tr.state === 'LOST' && tr.lostFadeS < 12;
      if (!isDetected && !isLost && !selection.showDebugUndetected) continue;

      seenIds.add(t.id);
      const ix = t.prevX + (t.x - t.prevX) * alpha;
      const iy = t.prevY + (t.y - t.prevY) * alpha;
      const drawX = isLost && !selection.showDebugUndetected ? tr.x : ix;
      const drawY = isLost && !selection.showDebugUndetected ? tr.y : iy;
      const fadeAlpha = isLost && !selection.showDebugUndetected ? Math.max(0.15, 1 - tr.lostFadeS / 12) : 1;

      if (simActive && (t.type === 'jet' || t.type === 'cruise' || t.type === 'ballistic' || t.type === 'arm' || t.damageSmoke)) {
        const trailCol = t.damageSmoke ? 0x64748b : t.type === 'ballistic' ? 0xf0abfc : t.type === 'cruise' ? 0xfda4af : 0xe2e8f0;
        this.trails.push(t.id, ix, iy, trailCol, false);
        if (t.damageSmoke && Math.random() < 0.7) {
          this.particles.spawn({
            kind: 'smoke',
            x: ix,
            y: iy,
            maxLife: 2.2,
            sizeStartM: 22,
            sizeEndM: 120,
            minPx: 4,
            color: 0x334155,
            alphaStart: 0.75,
          });
        } else if (t.type === 'ballistic' && iy > 15_000 && Math.random() < 0.6) {
          this.particles.emitExhaust(ix, iy, t.heading, iy, 0.35, false);
        }
      }

      this.renderThreatEntity(t, drawX, drawY, fadeAlpha, t.id === selection.selectedThreatId, tg);
    }

    // 6. Render live interceptors
    for (const m of world.interceptors) {
      if (!m.alive) continue;
      seenIds.add(m.id);
      const ix = m.prevX + (m.x - m.prevX) * alpha;
      const iy = m.prevY + (m.y - m.prevY) * alpha;
      const spec = INTERCEPTORS[m.specId];

      if (simActive) {
        this.trails.push(m.id, ix, iy, parseInt(spec.color.slice(1), 16), true);
        if (m.thrustFraction > 0.05) {
          this.particles.emitExhaust(ix, iy, m.heading, iy, m.thrustFraction, true);
        }
      }

      this.renderInterceptorEntity(m, ix, iy, m.id === selection.selectedInterceptorId, tg);
    }

    // Remove sprites for dead/hidden entities
    for (const [id, sp] of this.entitySprites.entries()) {
      if (!seenIds.has(id)) {
        sp.destroy();
        this.entitySprites.delete(id);
      }
    }

    // 7. Update & render trails + particle pool
    this.trails.render(simActive ? dtS : dtS * 0.1, this.camera);
    this.particles.update(simActive ? dtS : dtS * 0.15, this.camera, world.terrain, this.night);
  }

  private renderSites(sites: SiteState[]): void {
    const g = this.siteStructureGraphics;
    g.clear();
    const zoom = this.camera.zoom;
    const showLabels = zoom > 0.0014;

    for (const site of sites) {
      const s = this.camera.worldToScreen(site.x, site.y);
      const lbl = this.siteLabels.get(site.id);
      const sp = this.siteSprites.get(site.id);

      const onScreen = s.sx > -120 && s.sx < this.camera.viewportW + 120;
      if (lbl) {
        lbl.visible = onScreen && showLabels;
        lbl.position.set(s.sx, s.sy + 14);
        lbl.alpha = site.destroyed ? 0.35 : 0.82;
        lbl.style.fill = site.destroyed ? 0xef4444 : site.hasRadar && !site.radarOn ? 0xfbbf24 : 0xcbd5e1;
      }

      if (sp) {
        const asset = this.sprites.get('launchers', site.spriteKey);
        if (asset && onScreen && zoom > 0.008) {
          const visualLen = visualSpriteScaleMeters(asset.lengthM * 1.4, zoom);
          const pxW = Math.max(38, visualLen * zoom);
          sp.visible = true;
          sp.position.set(s.sx, s.sy + 4);
          sp.scale.set(pxW / asset.visibleSpanX);
          sp.alpha = site.destroyed ? 0.35 : 1;
        } else {
          sp.visible = false;
        }
      }

      if (!onScreen) continue;

      const dmgColor = site.destroyed ? 0x64748b : site.hp < site.maxHp * 0.5 ? 0xf59e0b : 0x38bdf8;
      if (site.kind === 'city') {
        const bw = Math.max(18, Math.min(90, 4_200 * zoom));
        const heights = [0.65, 1.0, 0.8, 1.25, 0.72, 0.9];
        heights.forEach((hf, idx) => {
          const bh = bw * 0.35 * hf;
          const bx = s.sx - bw * 0.5 + (idx / heights.length) * bw;
          g.rect(bx, s.sy - bh, bw / heights.length - 1, bh + 4).fill({
            color: site.destroyed ? 0x334155 : this.night ? 0x1e293b : 0x64748b,
          });
          if (!site.destroyed && this.night && bh > 8) {
            g.rect(bx + 1.5, s.sy - bh + 2, Math.max(1, bw / heights.length - 4), 2).fill({ color: 0xfde68a, alpha: 0.7 });
          }
        });
      } else if (site.kind === 'airbase') {
        const rw = Math.max(28, Math.min(130, 6_500 * zoom));
        g.rect(s.sx - rw * 0.5, s.sy - 2, rw, 5).fill({ color: site.destroyed ? 0x334155 : 0x475569 });
        g.rect(s.sx - rw * 0.38, s.sy - 9, rw * 0.28, 7).fill({ color: site.destroyed ? 0x1e293b : 0x94a3b8 });
        if (!site.destroyed) {
          for (let i = 0; i < 4; i++) {
            g.circle(s.sx - rw * 0.4 + i * rw * 0.26, s.sy + 0.5, 1.5).fill({ color: 0xfbbf24 });
          }
        }
      } else if (site.kind === 'command') {
        g.poly([s.sx - 11, s.sy + 2, s.sx - 7, s.sy - 8, s.sx + 7, s.sy - 8, s.sx + 11, s.sy + 2]).fill({
          color: site.destroyed ? 0x334155 : 0x0f766e,
        });
        g.rect(s.sx - 1, s.sy - 16, 2, 8).fill({ color: 0x94a3b8 });
        g.circle(s.sx, s.sy - 16, 2.2).fill({ color: site.destroyed ? 0xef4444 : 0x34d399 });
      } else if (site.kind === 'radar') {
        const mastH = Math.max(14, Math.min(44, site.mastHeightM * Math.max(zoom, 0.22)));
        g.moveTo(s.sx - 4, s.sy + 2).lineTo(s.sx, s.sy - mastH).lineTo(s.sx + 4, s.sy + 2).stroke({
          color: site.destroyed ? 0x475569 : 0x94a3b8,
          width: 1.8,
        });
        const spin = Math.cos(this.animTime * 2.2 + site.sweepAngle);
        const dishW = Math.max(5, 11 * Math.abs(spin));
        g.rect(s.sx - dishW * 0.5, s.sy - mastH - 4, dishW, 5).fill({
          color: site.destroyed ? 0x475569 : site.radarOn ? 0x22d3ee : 0xfbbf24,
        });
        // Subtle sweep cone
        if (site.radarOn && !site.destroyed) {
          g.circle(s.sx, s.sy - mastH - 2, 3.5 + 2.5 * Math.sin(this.animTime * 4)).stroke({
            color: 0x22d3ee,
            width: 1,
            alpha: 0.65,
          });
        }
      } else if (site.kind === 'battery' && (!sp || !sp.visible)) {
        // Crisp tactical SAM launcher icon when zoomed out
        g.rect(s.sx - 8, s.sy - 6, 16, 7).fill({ color: dmgColor });
        g.moveTo(s.sx - 3, s.sy - 6).lineTo(s.sx + 3, s.sy - 13).stroke({ color: 0xe2e8f0, width: 2.2 });
      }

      // Health bar underneath if damaged
      if (site.hp < site.maxHp && !site.destroyed) {
        const bw = 24;
        const frac = site.hp / site.maxHp;
        g.rect(s.sx - bw * 0.5, s.sy + 7, bw, 3).fill({ color: 0x0f172a, alpha: 0.8 });
        g.rect(s.sx - bw * 0.5, s.sy + 7, bw * frac, 3).fill({ color: frac > 0.45 ? 0x34d399 : 0xef4444 });
      }
    }
  }

  private renderThreatEntity(
    t: ThreatEntity,
    wx: number,
    wy: number,
    alpha: number,
    selected: boolean,
    tg: Graphics
  ): void {
    const s = this.camera.worldToScreen(wx, wy);
    if (s.sx < -80 || s.sx > this.camera.viewportW + 80 || s.sy < -80 || s.sy > this.camera.viewportH + 80) {
      const sp = this.entitySprites.get(t.id);
      if (sp) sp.visible = false;
      return;
    }

    const spec = THREATS[t.type];
    const color = t.track.state === 'PLOT' ? 0xfbbf24 : parseInt(spec.color.slice(1), 16);
    const visualLenM = visualSpriteScaleMeters(t.lengthM, this.camera.zoom);
    const spritePxW = visualLenM * this.camera.zoom;
    const asset = this.sprites.get(spec.category, t.spriteKey);

    // Selection reticle
    if (selected) {
      const r = Math.max(18, Math.min(48, spritePxW * 0.65 + 10));
      tg.moveTo(s.sx - r, s.sy - r + 7).lineTo(s.sx - r, s.sy - r).lineTo(s.sx - r + 7, s.sy - r)
        .moveTo(s.sx + r - 7, s.sy - r).lineTo(s.sx + r, s.sy - r).lineTo(s.sx + r, s.sy - r + 7)
        .moveTo(s.sx - r, s.sy + r - 7).lineTo(s.sx - r, s.sy + r).lineTo(s.sx - r + 7, s.sy + r)
        .moveTo(s.sx + r - 7, s.sy + r).lineTo(s.sx + r, s.sy + r).lineTo(s.sx + r, s.sy + r - 7)
        .stroke({ color: 0xffffff, width: 2, alpha: 0.95 });
    }

    // Use real sprite when zoomed close enough; tactical NATO icon when zoomed out!
    if (asset && spritePxW >= CAMERA_CFG.SPRITE_SWAP_PX) {
      let sp = this.entitySprites.get(t.id);
      if (!sp) {
        sp = new Sprite(asset.texture);
        sp.anchor.set(asset.pivotXNorm, asset.pivotYNorm);
        this.entityLayer.addChild(sp);
        this.entitySprites.set(t.id, sp);
      }
      const scale = spritePxW / asset.visibleSpanX;
      sp.visible = true;
      sp.position.set(s.sx, s.sy);
      // Section 11B: right-facing image rotated by heading, then scaled (1, roll)
      sp.rotation = -t.heading; // negate because screen Y goes downward while world Y goes upward!
      sp.scale.set(scale, scale * (t.roll === 0 ? 0.05 : t.roll));
      sp.alpha = alpha;

      // Helicopter spinning rotor shimmer / blades at hub boxes
      if (t.type === 'helicopter' && asset.mainRotorHubNorm) {
        const rg = this.rotorGraphics;
        const speedMult = t.damageSmoke ? 0.3 : 1.0;
        const bladeOsc = Math.abs(Math.cos(this.animTime * 22 * speedMult + t.phaseAngle));
        const dxMain = (asset.mainRotorHubNorm.x - asset.pivotXNorm) * asset.canvasW * scale;
        const dyMain = (asset.mainRotorHubNorm.y - asset.pivotYNorm) * asset.canvasH * scale * t.roll;
        const cosH = Math.cos(-t.heading);
        const sinH = Math.sin(-t.heading);
        const mx = s.sx + dxMain * cosH - dyMain * sinH;
        const my = s.sy + dxMain * sinH + dyMain * cosH;
        const rotorR = Math.max(8, spritePxW * 0.44);
        if (!asset.bakedRotors) {
          rg.ellipse(mx, my, rotorR, Math.max(2, rotorR * 0.08)).fill({ color: 0xe2e8f0, alpha: 0.28 });
          rg.moveTo(mx - rotorR * bladeOsc, my).lineTo(mx + rotorR * bladeOsc, my).stroke({
            color: 0x1e293b,
            width: 2,
            alpha: 0.9,
          });
        } else {
          // Subtle motion-blur sweep ellipse over baked helicopter rotors
          rg.ellipse(mx, my, rotorR * 0.96, Math.max(2, rotorR * 0.07)).fill({ color: 0xf8fafc, alpha: 0.14 * (0.5 + 0.5 * bladeOsc) });
        }
      }
      return;
    }

    // Hide sprite if below minimum size -> draw crisp tactical icon
    const sp = this.entitySprites.get(t.id);
    if (sp) sp.visible = false;

    const r = t.type === 'ballistic' ? 8 : t.type === 'drone' ? 5.5 : 7.5;
    if (t.track.state === 'PLOT') {
      // Unknown plot: amber square-diamond
      tg.circle(s.sx, s.sy, r).stroke({ color, width: 1.8, alpha });
      tg.circle(s.sx, s.sy, 2).fill({ color, alpha });
    } else if (t.type === 'ballistic' || t.type === 'cruise' || t.type === 'arm') {
      // Missile directional chevron
      const ang = -t.heading;
      const tipX = s.sx + Math.cos(ang) * (r + 3);
      const tipY = s.sy + Math.sin(ang) * (r + 3);
      const lX = s.sx + Math.cos(ang + 2.4) * r;
      const lY = s.sy + Math.sin(ang + 2.4) * r;
      const rX = s.sx + Math.cos(ang - 2.4) * r;
      const rY = s.sy + Math.sin(ang - 2.4) * r;
      tg.poly([tipX, tipY, lX, lY, rX, rY]).fill({ color, alpha: alpha * 0.9 });
    } else {
      // Hostile NATO diamond
      tg.moveTo(s.sx, s.sy - r)
        .lineTo(s.sx + r, s.sy)
        .lineTo(s.sx, s.sy + r)
        .lineTo(s.sx - r, s.sy)
        .closePath()
        .fill({ color, alpha: alpha * 0.28 })
        .stroke({ color, width: 1.8, alpha });
      // Velocity leader line
      const vLen = 14;
      const spMag = Math.max(1, Math.hypot(t.vx, t.vy));
      tg.moveTo(s.sx, s.sy).lineTo(s.sx + (t.vx / spMag) * vLen, s.sy - (t.vy / spMag) * vLen).stroke({
        color,
        width: 1.2,
        alpha: alpha * 0.7,
      });
    }
  }

  private renderInterceptorEntity(
    m: InterceptorEntity,
    wx: number,
    wy: number,
    selected: boolean,
    tg: Graphics
  ): void {
    const s = this.camera.worldToScreen(wx, wy);
    if (s.sx < -60 || s.sx > this.camera.viewportW + 60 || s.sy < -60 || s.sy > this.camera.viewportH + 60) {
      const sp = this.entitySprites.get(m.id);
      if (sp) sp.visible = false;
      return;
    }

    const spec = INTERCEPTORS[m.specId];
    const color = parseInt(spec.color.slice(1), 16);
    const visualLenM = visualSpriteScaleMeters(spec.lengthM, this.camera.zoom);
    const spritePxW = visualLenM * this.camera.zoom;
    const asset = this.sprites.get('interceptors', spec.spriteKey);

    if (selected) {
      tg.circle(s.sx, s.sy, Math.max(14, spritePxW * 0.65)).stroke({ color: 0xffffff, width: 1.6, alpha: 0.9 });
    }

    if (asset && spritePxW >= 18) {
      let sp = this.entitySprites.get(m.id);
      if (!sp) {
        sp = new Sprite(asset.texture);
        sp.anchor.set(asset.pivotXNorm, asset.pivotYNorm);
        this.entityLayer.addChild(sp);
        this.entitySprites.set(m.id, sp);
      }
      const scale = spritePxW / asset.visibleSpanX;
      sp.visible = true;
      sp.position.set(s.sx, s.sy);
      sp.rotation = -m.heading;
      sp.scale.set(scale);
      sp.alpha = 1;
      return;
    }

    const sp = this.entitySprites.get(m.id);
    if (sp) sp.visible = false;

    const ang = -m.heading;
    const r = 6.5;
    tg.poly([
      s.sx + Math.cos(ang) * (r + 3),
      s.sy + Math.sin(ang) * (r + 3),
      s.sx + Math.cos(ang + 2.5) * r,
      s.sy + Math.sin(ang + 2.5) * r,
      s.sx + Math.cos(ang - 2.5) * r,
      s.sy + Math.sin(ang - 2.5) * r,
    ]).fill({ color });
  }

  public pickEntityAtScreen(
    sx: number,
    sy: number,
    world: SimWorld
  ): { kind: 'threat' | 'interceptor'; id: string } | null {
    const thresholdPx = 28;
    let best: { kind: 'threat' | 'interceptor'; id: string; dist: number } | null = null;

    for (const m of world.interceptors) {
      if (!m.alive) continue;
      const p = this.camera.worldToScreen(m.x, m.y);
      const d = Math.hypot(p.sx - sx, p.sy - sy);
      if (d <= thresholdPx && (!best || d < best.dist)) {
        best = { kind: 'interceptor', id: m.id, dist: d };
      }
    }

    for (const t of world.threats) {
      if (!t.alive) continue;
      const isVisible = t.track.state === 'PLOT' || t.track.state === 'TRACKED' || t.track.state === 'IDENTIFIED';
      if (!isVisible) continue;
      const p = this.camera.worldToScreen(t.track.x, t.track.y);
      const d = Math.hypot(p.sx - sx, p.sy - sy);
      if (d <= thresholdPx && (!best || d < best.dist)) {
        best = { kind: 'threat', id: t.id, dist: d };
      }
    }

    return best ? { kind: best.kind, id: best.id } : null;
  }

  public destroy(): void {
    this.app.destroy(true, { children: true });
  }
}
