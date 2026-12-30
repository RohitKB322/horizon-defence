import { CAMERA_CFG, WORLD } from '../data/constants';

export type CameraMode = 'FREE' | 'FOLLOW' | 'CINEMATIC' | 'LAUNCH_DIRECTOR' | 'IMPACT_HOLD';

export interface CameraTarget {
  x: number;
  y: number;
  vx: number;
  vy: number;
  desiredZoom?: number;
  secondaryX?: number;
  secondaryY?: number;
}

export interface DirectorState {
  interceptorId: string;
  targetId: string;
  launcherX: number;
  launcherY: number;
  elapsedS: number;
  phase: 'launcher' | 'ride' | 'cinematic';
}

export interface ImpactHoldState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  elapsedS: number;
  durationS: number;
  zoom: number;
  label: string;
}

/**
 * Computes a comfortable world zoom so an object of `lengthM` (with smart visual scale)
 * fills roughly `targetPx` on screen, keeping sprites crisp and readable without awkward tiny dots!
 */
export function visualSpriteScaleMeters(lengthM: number, zoom: number): number {
  const realPx = lengthM * zoom;
  if (realPx >= 150) return lengthM;
  if (zoom < 0.004) return lengthM; // full overview keeps tactical icons
  // Smooth readability boost so F-16, Mi-25, S-400, 48N6, Akash look crisp at calm zoom (0.15-0.45 px/m)!
  const boostFactor = Math.max(1, Math.min(18, 92 / Math.max(4, realPx)));
  return Math.min(lengthM * boostFactor, lengthM * 18);
}

export function idealZoomForLength(lengthM: number, _targetPx: number = CAMERA_CFG.INSPECT_SPRITE_PX): number {
  // Calm, WebGL-stable tracking zoom — sprites stay large via visualSpriteScaleMeters!
  if (lengthM >= 14) return 0.22;
  if (lengthM >= 8) return 0.28;
  return 0.34;
}

export class Camera {
  public x = WORLD.WIDTH_M * 0.44;
  public y = 32_000;
  public zoom = 0.0025; // px per metre
  public viewportW = 1280;
  public viewportH = 720;

  public mode: CameraMode = 'FREE';
  public followEntityId: string | null = null;
  public followEntityKind: 'interceptor' | 'threat' | null = null;
  public director: DirectorState | null = null;
  public impactHold: ImpactHoldState | null = null;
  public manualZoomOverride = false;

  private vxPan = 0;
  private vyPan = 0;
  private smoothVelX = 0;
  private smoothVelY = 0;
  private smoothVelZoom = 0;

  private shakeMag = 0;
  private shakeTime = 0;
  public shakeOffsetX = 0;
  public shakeOffsetY = 0;

  public setViewport(w: number, h: number): void {
    this.viewportW = Math.max(100, w);
    this.viewportH = Math.max(100, h);
    this.zoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, this.zoom));
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  public getMinZoom(): number {
    const fitW = this.viewportW / (WORLD.WIDTH_M * 1.03);
    const fitH = this.viewportH / (WORLD.HEIGHT_M * 1.06);
    return Math.max(CAMERA_CFG.MIN_ZOOM * 0.65, Math.min(fitW, fitH));
  }

  public worldToScreen(wx: number, wy: number): { sx: number; sy: number } {
    return {
      sx: (wx - this.x) * this.zoom + this.viewportW * 0.5 + this.shakeOffsetX,
      sy: (this.y - wy) * this.zoom + this.viewportH * 0.5 + this.shakeOffsetY,
    };
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    return {
      wx: (sx - this.viewportW * 0.5) / this.zoom + this.x,
      wy: this.y - (sy - this.viewportH * 0.5) / this.zoom,
    };
  }

  public getVisibleBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    const halfW = this.viewportW / (2 * this.zoom);
    const halfH = this.viewportH / (2 * this.zoom);
    return {
      minX: this.x - halfW,
      maxX: this.x + halfW,
      minY: this.y - halfH,
      maxY: this.y + halfH,
    };
  }

  public setOverview(): void {
    this.clearSequences();
    this.vxPan = 0;
    this.vyPan = 0;
    const fitW = (this.viewportW * 0.96) / WORLD.WIDTH_M;
    const fitH = (this.viewportH * 0.88) / WORLD.HEIGHT_M;
    this.zoom = Math.max(this.getMinZoom(), Math.min(fitW, fitH));
    this.x = WORLD.WIDTH_M * 0.5;
    this.y = WORLD.HEIGHT_M * 0.42;
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  public focusBase(): void {
    this.clearSequences();
    this.vxPan = 0;
    this.vyPan = 0;
    // Frame the S-400 & Akash batteries close enough to actually appreciate the launchers!
    this.zoom = Math.max(this.getMinZoom(), Math.min(0.025, this.viewportW / 120_000));
    this.x = 128_000;
    this.y = Math.min(26_000, this.viewportH / (2.5 * this.zoom));
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  public focusWorldPoint(wx: number, wy: number, targetZoom?: number): void {
    this.clearSequences();
    this.vxPan = 0;
    this.vyPan = 0;
    if (targetZoom !== undefined) {
      this.zoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, targetZoom));
    }
    this.x = wx;
    this.y = wy;
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  /**
   * Immediately follows an object AND smoothly auto-zooms to crisp close-up hero framing
   * so you can see the actual F-16 / Mi-25 / cruise / ballistic / interceptor sprites!
   */
  public follow(id: string, kind: 'interceptor' | 'threat', cinematic = false, targetLengthM = 12): void {
    this.director = null;
    this.impactHold = null;
    this.followEntityId = id;
    this.followEntityKind = kind;
    this.mode = cinematic ? 'CINEMATIC' : 'FOLLOW';
    this.manualZoomOverride = false;
    this.vxPan = 0;
    this.vyPan = 0;
    this.smoothVelX = 0;
    this.smoothVelY = 0;
    this.smoothVelZoom = 0;
    // Nudge zoom upward immediately if currently way out in theatre overview
    if (this.zoom < 0.08 && !cinematic) {
      this.zoom = Math.max(this.zoom, Math.min(0.18, idealZoomForLength(targetLengthM) * 0.25));
    }
  }

  /**
   * Automated cinema Launch-to-Kill sequence requested by the player:
   * 1) Frames the firing launcher close up during ignition/cold-launch (2.1s)
   * 2) Rides the interceptor smoothly with close-up exhaust plume
   * 3) Auto-frames interceptor + target together on terminal approach
   * 4) Holds on explosion & falling broken debris after impact (4.0s)!
   */
  public startLaunchDirector(
    interceptorId: string,
    targetId: string,
    launcherX: number,
    launcherY: number
  ): void {
    this.impactHold = null;
    this.followEntityId = interceptorId;
    this.followEntityKind = 'interceptor';
    this.mode = 'LAUNCH_DIRECTOR';
    this.manualZoomOverride = false;
    this.director = {
      interceptorId,
      targetId,
      launcherX,
      launcherY,
      elapsedS: 0,
      phase: 'launcher',
    };
    this.vxPan = 0;
    this.vyPan = 0;
    this.smoothVelX = 0;
    this.smoothVelY = 0;
    this.smoothVelZoom = 0;
  }

  /**
   * Holds camera smoothly on an explosion / tumbling breakup scene so hits never abruptly snap away.
   */
  public holdImpact(x: number, y: number, vx: number, vy: number, label = 'IMPACT'): void {
    const keepZoom = Math.max(0.08, Math.min(0.45, this.zoom));
    this.director = null;
    this.followEntityId = null;
    this.followEntityKind = null;
    this.mode = 'IMPACT_HOLD';
    this.impactHold = {
      x,
      y,
      vx: vx * 0.14,
      vy: vy * 0.14 - 22,
      elapsedS: 0,
      durationS: CAMERA_CFG.POST_HIT_HOLD_S,
      zoom: keepZoom,
      label,
    };
    this.smoothVelX = 0;
    this.smoothVelY = 0;
    this.smoothVelZoom = 0;
  }

  public clearSequences(): void {
    this.mode = 'FREE';
    this.followEntityId = null;
    this.followEntityKind = null;
    this.director = null;
    this.impactHold = null;
    this.manualZoomOverride = false;
  }

  public cancelFollow(): void {
    this.clearSequences();
  }

  /** Manual drag in screen pixels. Immediately switches back to FREE mode. */
  public panByScreen(dsx: number, dsy: number, dtS = 0.016): void {
    this.clearSequences();
    const dwx = -dsx / this.zoom;
    const dwy = dsy / this.zoom;
    this.x += dwx;
    this.y += dwy;
    const safeDt = Math.max(0.008, dtS);
    this.vxPan = dwx / safeDt;
    this.vyPan = dwy / safeDt;
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  /** Pointer-anchored zoom (wheel or pinch). Allows manual zoom while staying in FOLLOW mode! */
  public zoomAtScreen(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy);
    const nextZoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, this.zoom * factor));
    this.zoom = nextZoom;
    if (this.mode === 'FOLLOW' || this.mode === 'CINEMATIC' || this.mode === 'LAUNCH_DIRECTOR') {
      this.manualZoomOverride = true;
    } else {
      const after = this.screenToWorld(sx, sy);
      this.x += before.wx - after.wx;
      this.y += before.wy - after.wy;
    }
    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  public stepZoomCenter(factor: number): void {
    this.zoomAtScreen(this.viewportW * 0.5, this.viewportH * 0.5, factor);
  }

  public addShake(intensity: number): void {
    this.shakeMag = Math.min(18, Math.max(this.shakeMag, intensity * 9));
  }

  private springToward(destX: number, destY: number, destZoom: number, dt: number, smoothTime: number = CAMERA_CFG.FOLLOW_SMOOTH_TIME): void {
    const omega = 2 / smoothTime;
    const exp = Math.exp(-omega * dt);

    const dx = this.x - destX;
    const tempX = (this.smoothVelX + omega * dx) * dt;
    this.smoothVelX = (this.smoothVelX - omega * tempX) * exp;
    this.x = destX + (dx + tempX) * exp;

    const dy = this.y - destY;
    const tempY = (this.smoothVelY + omega * dy) * dt;
    this.smoothVelY = (this.smoothVelY - omega * tempY) * exp;
    this.y = destY + (dy + tempY) * exp;

    if (!this.manualZoomOverride) {
      // Smoothly interpolate zoom in log space so zooming from 0.002 -> 1.2 feels buttery & fast!
      const logCur = Math.log(Math.max(1e-5, this.zoom));
      const logDest = Math.log(Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, destZoom)));
      const dLog = logCur - logDest;
      const tempZ = (this.smoothVelZoom + omega * dLog) * dt;
      this.smoothVelZoom = (this.smoothVelZoom - omega * tempZ) * exp;
      this.zoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, Math.exp(logDest + (dLog + tempZ) * exp)));
    }
  }

  public update(dtS: number, followTarget: CameraTarget | null): void {
    const dt = Math.min(0.05, Math.max(0.001, dtS));

    if (this.mode === 'IMPACT_HOLD' && this.impactHold) {
      const ih = this.impactHold;
      ih.elapsedS += dt;
      ih.x += ih.vx * dt;
      ih.y = Math.max(80, ih.y + ih.vy * dt);
      ih.vy -= 14 * dt; // follow falling debris drift gently!
      this.springToward(ih.x, ih.y, ih.zoom, dt, 0.35);
      if (ih.elapsedS >= ih.durationS) {
        this.clearSequences();
      }
    } else if (this.mode === 'LAUNCH_DIRECTOR' && this.director && followTarget) {
      const dir = this.director;
      dir.elapsedS += dt;
      const hasSecondary = followTarget.secondaryX !== undefined && followTarget.secondaryY !== undefined;
      const distToTarget = hasSecondary
        ? Math.hypot(followTarget.x - followTarget.secondaryX!, followTarget.y - followTarget.secondaryY!)
        : Infinity;

      if (dir.elapsedS < CAMERA_CFG.LAUNCH_SHOWCASE_S) {
        dir.phase = 'launcher';
        // Calm close-up framing of the firing S-400 / Akash launcher + rising missile
        const midX = (dir.launcherX + followTarget.x) * 0.5;
        const midY = Math.max(dir.launcherY + 180, (dir.launcherY + followTarget.y) * 0.5);
        this.springToward(midX, midY, 0.24, dt, 0.3);
      } else if (distToTarget < 16_000 && hasSecondary) {
        dir.phase = 'cinematic';
        const sx = followTarget.secondaryX!;
        const sy = followTarget.secondaryY!;
        const destX = (followTarget.x + sx) * 0.5;
        const destY = (followTarget.y + sy) * 0.5;
        const spanX = Math.max(2_200, Math.abs(followTarget.x - sx) * CAMERA_CFG.CINEMATIC_PADDING);
        const spanY = Math.max(1_200, Math.abs(followTarget.y - sy) * CAMERA_CFG.CINEMATIC_PADDING);
        const destZoom = Math.min(0.42, Math.max(0.05, Math.min(this.viewportW / spanX, this.viewportH / spanY)));
        this.springToward(destX, destY, destZoom, dt, 0.28);
      } else {
        dir.phase = 'ride';
        const destX = followTarget.x + followTarget.vx * 0.14;
        const destY = followTarget.y + followTarget.vy * 0.14;
        this.springToward(destX, destY, followTarget.desiredZoom ?? 0.28, dt, 0.24);
      }
    } else if ((this.mode === 'FOLLOW' || this.mode === 'CINEMATIC') && followTarget) {
      let destX = followTarget.x + followTarget.vx * CAMERA_CFG.FOLLOW_LOOKAHEAD_S;
      let destY = followTarget.y + followTarget.vy * CAMERA_CFG.FOLLOW_LOOKAHEAD_S;
      let destZoom = followTarget.desiredZoom ?? CAMERA_CFG.FOLLOW_DEFAULT_ZOOM;

      if (this.mode === 'CINEMATIC' && followTarget.secondaryX !== undefined && followTarget.secondaryY !== undefined) {
        const sx = followTarget.secondaryX;
        const sy = followTarget.secondaryY;
        destX = (followTarget.x + sx) * 0.5;
        destY = (followTarget.y + sy) * 0.5;
        const spanX = Math.max(1_200, Math.abs(followTarget.x - sx) * CAMERA_CFG.CINEMATIC_PADDING);
        const spanY = Math.max(800, Math.abs(followTarget.y - sy) * CAMERA_CFG.CINEMATIC_PADDING);
        destZoom = Math.min(0.45, Math.max(this.getMinZoom(), Math.min(this.viewportW / spanX, this.viewportH / spanY)));
      }

      this.springToward(destX, destY, destZoom, dt);
    } else if (this.mode === 'FREE') {
      const damping = Math.exp(-CAMERA_CFG.INERTIA_DAMPING * dt);
      this.x += this.vxPan * dt;
      this.y += this.vyPan * dt;
      this.vxPan *= damping;
      this.vyPan *= damping;
      if (Math.hypot(this.vxPan, this.vyPan) * this.zoom < 4) {
        this.vxPan = 0;
        this.vyPan = 0;
      }
    }

    if (this.shakeMag > 0.15) {
      this.shakeTime += dt * 42;
      this.shakeOffsetX = Math.sin(this.shakeTime * 1.37) * this.shakeMag;
      this.shakeOffsetY = Math.cos(this.shakeTime * 1.91) * this.shakeMag;
      this.shakeMag *= Math.exp(-CAMERA_CFG.SHAKE_DECAY * dt);
    } else {
      this.shakeMag = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }

    // Only clamp bounds firmly in FREE mode so tracking/cinematic camera never fights the boundary!
    if (this.mode === 'FREE') {
      this.clampBounds();
    } else {
      this.y = Math.max(0, Math.min(WORLD.HEIGHT_M + 10_000, this.y));
    }
  }

  public clampBounds(): void {
    const halfW = this.viewportW / (2 * this.zoom);
    const halfH = this.viewportH / (2 * this.zoom);
    const marginX = Math.min(WORLD.WIDTH_M * 0.12, halfW * 0.25);
    const minX = -marginX + halfW * 0.35;
    const maxX = WORLD.WIDTH_M + marginX - halfW * 0.35;
    if (minX <= maxX) {
      this.x = Math.max(minX, Math.min(maxX, this.x));
    } else {
      this.x = WORLD.WIDTH_M * 0.5;
    }

    const minY = Math.max(-1_800, -halfH * 0.15);
    const maxY = WORLD.HEIGHT_M + 22_000;
    this.y = Math.max(minY, Math.min(maxY, this.y));
  }
}
