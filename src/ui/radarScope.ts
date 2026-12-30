import { WORLD } from '../data/constants';
import { THREATS } from '../data/threats';
import type { SimWorld } from '../sim/world';

/**
 * Classic rotating phosphor air-defence sweep radar scope for the left C2 drawer.
 */
export class RadarScopeWidget {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private angle = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  public render(world: SimWorld, dtS: number, selectedThreatId: string | null): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(cx, cy) - 6;

    const anyRadarOn = world.sites.some((s) => s.hasRadar && s.radarOn && !s.destroyed);
    if (anyRadarOn) {
      this.angle = (this.angle + dtS * 1.45) % (Math.PI * 2);
    }

    ctx.clearRect(0, 0, w, h);

    // Circular phosphor base
    const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    bg.addColorStop(0, anyRadarOn ? 'rgba(6, 40, 48, 0.95)' : 'rgba(18, 22, 28, 0.95)');
    bg.addColorStop(1, 'rgba(3, 14, 22, 0.98)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Range rings (150, 300, 450, 600 km equivalent from left edge center)
    ctx.strokeStyle = anyRadarOn ? 'rgba(34, 211, 238, 0.2)' : 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (r * i) / 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Sweep wedge
    if (anyRadarOn) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.angle);
      const sg = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
      sg.addColorStop(0, 'rgba(34, 211, 238, 0.35)');
      sg.addColorStop(1, 'rgba(34, 211, 238, 0.02)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, -0.55, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(103, 232, 249, 0.92)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(r, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Map world X (0..600km) and altitude/range offset onto scope centered around EW radar (112 km)
    const refX = 148_000;
    const maxRange = 460_000;
    for (const t of world.threats) {
      if (!t.alive) continue;
      if (t.track.state === 'UNDETECTED') continue;
      const dx = t.track.x - refX;
      const altRatio = Math.min(1, t.track.y / WORLD.HEIGHT_M);
      // Display azimuth-like spread using altitude and track id so overlapping tracks separate clearly
      const px = cx + (dx / maxRange) * r;
      const py = cy + ((t.trackId % 2 === 0 ? -1 : 1) * (0.12 + altRatio * 0.65) * r * 0.55);
      if (Math.hypot(px - cx, py - cy) > r - 3) continue;

      const isSel = t.id === selectedThreatId;
      ctx.fillStyle = isSel ? '#ffffff' : t.track.state === 'PLOT' ? '#fbbf24' : THREATS[t.type].color;
      ctx.beginPath();
      ctx.arc(px, py, isSel ? 3.5 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px, py, 6.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Live interceptors
    for (const m of world.interceptors) {
      if (!m.alive) continue;
      const px = cx + ((m.x - refX) / maxRange) * r;
      const py = cy - (m.y / WORLD.HEIGHT_M) * r * 0.35;
      if (Math.hypot(px - cx, py - cy) > r - 2) continue;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    }

    // Outer bezel
    ctx.strokeStyle = anyRadarOn ? 'rgba(56, 189, 248, 0.55)' : 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    if (!anyRadarOn) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('RADAR OFF', cx, cy + 4);
    }
  }
}
