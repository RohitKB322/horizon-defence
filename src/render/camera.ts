import { CAMERA_CFG, WORLD } from '../data/constants';

export type CameraMode = 'FREE' | 'FOLLOW' | 'CINEMATIC';

export interface CameraTarget {
  x: number;
  y: number;
  vx: number;
  vy: number;
  secondaryX?: number;
  secondaryY?: number;
}

export class Camera {
  public x = WORLD.WIDTH_M * 0.42;
  public y = 32_000;
  public zoom = 0.0025; // px per metre
  public viewportW = 1280;
  public viewportH = 720;

  public mode: CameraMode = 'FREE';
  public followEntityId: string | null = null;
  public followEntityKind: 'interceptor' | 'threat' | null = null;

  private vxPan = 0; // world m/s inertia
  private vyPan = 0;
  private smoothVelX = 0; // critically damped spring velocity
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
    this.clampBounds();
  }

  public getMinZoom(): number {
    // Allow seeing the full 600 km x 150 km theatre comfortably on any landscape viewport
    const fitW = this.viewportW / (WORLD.WIDTH_M * 1.04);
    const fitH = this.viewportH / (WORLD.HEIGHT_M * 1.08);
    return Math.max(CAMERA_CFG.MIN_ZOOM * 0.6, Math.min(fitW, fitH));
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
    this.mode = 'FREE';
    this.followEntityId = null;
    this.followEntityKind = null;
    this.vxPan = 0;
    this.vyPan = 0;
    const fitW = (this.viewportW * 0.96) / WORLD.WIDTH_M;
    const fitH = (this.viewportH * 0.88) / WORLD.HEIGHT_M;
    this.zoom = Math.max(this.getMinZoom(), Math.min(fitW, fitH));
    this.x = WORLD.WIDTH_M * 0.5;
    this.y = WORLD.HEIGHT_M * 0.44;
    this.clampBounds();
  }

  public focusBase(): void {
    this.mode = 'FREE';
    this.followEntityId = null;
    this.followEntityKind = null;
    this.vxPan = 0;
    this.vyPan = 0;
    this.zoom = Math.max(this.getMinZoom(), Math.min(0.012, this.viewportW / 185_000));
    this.x = 112_000;
    this.y = Math.min(34_000, this.viewportH / (2.4 * this.zoom));
    this.clampBounds();
  }

  public focusWorldPoint(wx: number, wy: number, targetZoom?: number): void {
    this.mode = 'FREE';
    this.followEntityId = null;
    this.followEntityKind = null;
    this.vxPan = 0;
    this.vyPan = 0;
    if (targetZoom !== undefined) {
      this.zoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, targetZoom));
    }
    this.x = wx;
    this.y = wy;
    this.clampBounds();
  }

  public follow(id: string, kind: 'interceptor' | 'threat', cinematic = false): void {
    this.followEntityId = id;
    this.followEntityKind = kind;
    this.mode = cinematic ? 'CINEMATIC' : 'FOLLOW';
    this.vxPan = 0;
    this.vyPan = 0;
    this.smoothVelX = 0;
    this.smoothVelY = 0;
    this.smoothVelZoom = 0;
  }

  public cancelFollow(): void {
    if (this.mode !== 'FREE') {
      this.mode = 'FREE';
      this.followEntityId = null;
      this.followEntityKind = null;
    }
  }

  /** Manual drag in screen pixels. Immediately switches back to FREE mode. */
  public panByScreen(dsx: number, dsy: number, dtS = 0.016): void {
    this.cancelFollow();
    const dwx = -dsx / this.zoom;
    const dwy = dsy / this.zoom;
    this.x += dwx;
    this.y += dwy;
    const safeDt = Math.max(0.008, dtS);
    this.vxPan = dwx / safeDt;
    this.vyPan = dwy / safeDt;
    this.clampBounds();
  }

  /** Pointer-anchored zoom (wheel or pinch). */
  public zoomAtScreen(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy);
    const nextZoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, this.zoom * factor));
    this.zoom = nextZoom;
    const after = this.screenToWorld(sx, sy);
    this.x += before.wx - after.wx;
    this.y += before.wy - after.wy;
    this.clampBounds();
  }

  public addShake(intensity: number): void {
    this.shakeMag = Math.min(18, Math.max(this.shakeMag, intensity * 9));
  }

  public update(dtS: number, followTarget: CameraTarget | null): void {
    const dt = Math.min(0.05, Math.max(0.001, dtS));

    if ((this.mode === 'FOLLOW' || this.mode === 'CINEMATIC') && followTarget) {
      let destX = followTarget.x + followTarget.vx * CAMERA_CFG.FOLLOW_LOOKAHEAD_S;
      let destY = followTarget.y + followTarget.vy * CAMERA_CFG.FOLLOW_LOOKAHEAD_S;
      let destZoom = Math.max(this.zoom, CAMERA_CFG.FOLLOW_MIN_ZOOM);

      if (this.mode === 'CINEMATIC' && followTarget.secondaryX !== undefined && followTarget.secondaryY !== undefined) {
        const sx = followTarget.secondaryX;
        const sy = followTarget.secondaryY;
        destX = (followTarget.x + sx) * 0.5;
        destY = (followTarget.y + sy) * 0.5;
        const spanX = Math.max(2_200, Math.abs(followTarget.x - sx) * CAMERA_CFG.CINEMATIC_PADDING);
        const spanY = Math.max(1_400, Math.abs(followTarget.y - sy) * CAMERA_CFG.CINEMATIC_PADDING);
        destZoom = Math.min(
          CAMERA_CFG.MAX_ZOOM * 0.45,
          Math.max(this.getMinZoom(), Math.min(this.viewportW / spanX, this.viewportH / spanY))
        );
      } else {
        destZoom = Math.max(CAMERA_CFG.FOLLOW_DEFAULT_ZOOM * 0.35, Math.min(0.28, this.zoom));
      }

      // Critically damped spring smoothing for zero jitter
      const omega = 2 / CAMERA_CFG.FOLLOW_SMOOTH_TIME;
      const exp = Math.exp(-omega * dt);

      const dx = this.x - destX;
      const tempX = (this.smoothVelX + omega * dx) * dt;
      this.smoothVelX = (this.smoothVelX - omega * tempX) * exp;
      this.x = destX + (dx + tempX) * exp;

      const dy = this.y - destY;
      const tempY = (this.smoothVelY + omega * dy) * dt;
      this.smoothVelY = (this.smoothVelY - omega * tempY) * exp;
      this.y = destY + (dy + tempY) * exp;

      const dz = this.zoom - destZoom;
      const tempZ = (this.smoothVelZoom + omega * dz) * dt;
      this.smoothVelZoom = (this.smoothVelZoom - omega * tempZ) * exp;
      this.zoom = Math.max(this.getMinZoom(), Math.min(CAMERA_CFG.MAX_ZOOM, destZoom + (dz + tempZ) * exp));
    } else if (this.mode === 'FREE') {
      // Smooth swipe inertia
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

    // Mild damped screen shake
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

    this.clampBounds();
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
