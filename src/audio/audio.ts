import { WORLD } from '../data/constants';
import type { SimEvent } from '../sim/types';

/**
 * Pure WebAudio procedural sound engine. No external audio files required.
 * Respects mute toggle, space silence (>= 85 km), and speed-of-sound boom delay!
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private unlocked = false;
  private noiseBuf: AudioBuffer | null = null;

  public unlock(): void {
    if (this.unlocked) return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      // Pre-bake 2s white noise buffer for launches and explosions
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 2, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
      this.unlocked = true;
    } catch {
      // Ignore if audio unavailable
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public handleEvent(ev: SimEvent, camX: number, camY: number): void {
    if (!this.enabled || !this.ctx || !this.noiseBuf) return;

    if (ev.type === 'launch') {
      this.playLaunch(ev.launchStyle);
    } else if (ev.type === 'trackNew') {
      this.playAlert();
    } else if (ev.type === 'trackState') {
      this.playPing();
    } else if (ev.type === 'detonate') {
      // Space is silent (>= 85 km)!
      if (ev.altM >= WORLD.SPACE_ALT_M) return;
      const dist = Math.hypot(ev.x - camX, ev.y - camY);
      // Distant boom delayed realistically (capped so player hears feedback cleanly)
      const delayS = Math.min(2.6, dist / 28_000);
      const atten = Math.max(0.18, Math.min(1, 1 - dist / 260_000));
      this.playBoom(delayS, atten, ev.hitKind === 'kill' ? 1.1 : 0.72);
    }
  }

  private playLaunch(style: 'cold' | 'hot'): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(style === 'cold' ? 520 : 1200, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 1.1);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(style === 'cold' ? 0.16 : 0.24, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (style === 'cold' ? 0.9 : 1.35));

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + 1.4);

    if (style === 'cold') {
      // Pop thump for canister ejection charge
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.22);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.26, now);
      g2.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(g2).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    }
  }

  private playBoom(delayS: number, volume: number, size: number): void {
    const ctx = this.ctx!;
    const start = ctx.currentTime + delayS;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(750 * size, start);
    filter.frequency.exponentialRampToValueAtTime(85, start + 1.2 * size);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.28 * volume, start + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 1.35 * size);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(start);
    src.stop(start + 1.4 * size);
  }

  private playPing(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  private playAlert(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.13;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? 880 : 1120, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.12);
    }
  }
}
