import { WORLD } from '../data/constants';
import { THREATS } from '../data/threats';
import type { Camera } from '../render/camera';
import { sampleTerrainHeight } from '../sim/terrain';
import type { SimWorld } from '../sim/world';

export class MinimapWidget {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private onJump: (wx: number, wy: number) => void;
  private dragging = false;

  constructor(canvas: HTMLCanvasElement, onJump: (wx: number, wy: number) => void) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.onJump = onJump;

    const jumpFromEvent = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const fx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const fy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      this.onJump(fx * WORLD.WIDTH_M, (1 - fy) * WORLD.HEIGHT_M);
    };

    canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      jumpFromEvent(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      e.stopPropagation();
      jumpFromEvent(e);
    });
    canvas.addEventListener('pointerup', () => {
      this.dragging = false;
    });
  }

  public render(world: SimWorld, camera: Camera, selectedThreatId: string | null): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    // Sky bands mini background
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#02050c');
    g.addColorStop(0.45, '#0b1e38');
    g.addColorStop(0.85, '#194066');
    g.addColorStop(1, '#2d5a7a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Space altitude line (85 km)
    const spaceY = h * (1 - WORLD.SPACE_ALT_M / WORLD.HEIGHT_M);
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, spaceY);
    ctx.lineTo(w, spaceY);
    ctx.stroke();

    // Terrain profile (slightly exaggerated vertically for instant readability on minimap)
    ctx.fillStyle = '#1e2c26';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) {
      const wx = (x / w) * WORLD.WIDTH_M;
      const th = sampleTerrainHeight(world.terrain, wx);
      const ty = h - Math.max(2, (th / 14_000) * h);
      ctx.lineTo(x, ty);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Sites
    for (const s of world.sites) {
      const sx = (s.x / WORLD.WIDTH_M) * w;
      const sy = h - 5;
      ctx.fillStyle = s.destroyed ? '#ef4444' : s.isBattery ? '#38bdf8' : s.hasRadar ? '#22d3ee' : '#cbd5e1';
      ctx.fillRect(sx - 1.5, sy - 2, 3, 4);
    }

    // Detected threats
    for (const t of world.threats) {
      if (!t.alive) continue;
      if (t.track.state === 'UNDETECTED') continue;
      const tx = (t.track.x / WORLD.WIDTH_M) * w;
      const ty = h * (1 - t.track.y / WORLD.HEIGHT_M);
      ctx.fillStyle = t.id === selectedThreatId ? '#ffffff' : THREATS[t.type].color;
      ctx.beginPath();
      ctx.arc(tx, ty, t.id === selectedThreatId ? 3.2 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Interceptors
    for (const m of world.interceptors) {
      if (!m.alive) continue;
      const mx = (m.x / WORLD.WIDTH_M) * w;
      const my = h * (1 - m.y / WORLD.HEIGHT_M);
      ctx.fillStyle = '#60a5fa';
      ctx.fillRect(mx - 1.2, my - 1.2, 2.4, 2.4);
    }

    // Camera viewport box
    const b = camera.getVisibleBounds();
    const x0 = Math.max(0, (b.minX / WORLD.WIDTH_M) * w);
    const x1 = Math.min(w, (b.maxX / WORLD.WIDTH_M) * w);
    const y0 = Math.max(0, h * (1 - b.maxY / WORLD.HEIGHT_M));
    const y1 = Math.min(h, h * (1 - b.minY / WORLD.HEIGHT_M));
    ctx.strokeStyle = 'rgba(255,255,255,0.82)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x0, y0, Math.max(4, x1 - x0), Math.max(4, y1 - y0));
  }
}
