import { Graphics } from 'pixi.js';
import { WORLD } from '../data/constants';
import type { Camera } from './camera';

interface TrailSample {
  x: number;
  y: number;
  age: number;
  altM: number;
}

interface TrailTrack {
  color: number;
  maxAge: number;
  widthPx: number;
  samples: TrailSample[];
  active: boolean;
}

export class TrailSystem {
  public readonly graphics = new Graphics();
  private tracks = new Map<string, TrailTrack>();
  private maxPoints = 110;

  public setMaxPoints(n: number): void {
    this.maxPoints = n;
  }

  public clear(): void {
    this.tracks.clear();
    this.graphics.clear();
  }

  public push(id: string, x: number, y: number, color: number, isInterceptor: boolean): void {
    let tr = this.tracks.get(id);
    if (!tr) {
      tr = {
        color,
        maxAge: isInterceptor ? 11.5 : 8.0,
        widthPx: isInterceptor ? 2.4 : 1.5,
        samples: [],
        active: true,
      };
      this.tracks.set(id, tr);
    }
    tr.active = true;
    const last = tr.samples[tr.samples.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) > 95) {
      tr.samples.push({ x, y, age: 0, altM: y });
      if (tr.samples.length > this.maxPoints) {
        tr.samples.shift();
      }
    }
  }

  public render(dtS: number, camera: Camera): void {
    const g = this.graphics;
    g.clear();

    for (const [id, tr] of this.tracks.entries()) {
      for (let i = tr.samples.length - 1; i >= 0; i--) {
        const s = tr.samples[i];
        // Trails fade much faster above 40 km
        const rate = s.altM > WORLD.THIN_TRAIL_ALT_M ? 3.2 : 1.0;
        s.age += dtS * rate;
        if (s.age >= tr.maxAge) {
          tr.samples.splice(i, 1);
        }
      }
      if (tr.samples.length < 2) {
        if (!tr.active) this.tracks.delete(id);
        continue;
      }

      for (let i = 1; i < tr.samples.length; i++) {
        const a = tr.samples[i - 1];
        const b = tr.samples[i];
        const fade = 1 - b.age / tr.maxAge;
        const altThin = b.altM > WORLD.THIN_TRAIL_ALT_M ? 0.38 : 1.0;
        const sa = camera.worldToScreen(a.x, a.y);
        const sb = camera.worldToScreen(b.x, b.y);
        if (
          (sa.sx < -40 && sb.sx < -40) ||
          (sa.sx > camera.viewportW + 40 && sb.sx > camera.viewportW + 40)
        ) {
          continue;
        }
        g.moveTo(sa.sx, sa.sy);
        g.lineTo(sb.sx, sb.sy);
        g.stroke({
          color: tr.color,
          width: Math.max(0.8, tr.widthPx * fade * altThin),
          alpha: Math.max(0, fade * 0.58 * altThin),
        });
      }
      tr.active = false;
    }
  }
}
