import { describe, expect, it } from 'vitest';
import { SimWorld } from '../src/sim/world';

describe('Balance smoke check', () => {
  it('evaluates representative interceptor vs threat engagements', () => {
    const scenarios = [
      { label: '48N6 vs Jet (medium)', spec: '48n6' as const, type: 'jet' as const, x: 260_000, alt: 9_500, vx: -330 },
      { label: '9M96E2 vs Cruise (low)', spec: '9m96e2' as const, type: 'cruise' as const, x: 215_000, alt: 2_600, vx: -245 },
      { label: 'Akash vs Drone (close)', spec: 'akash' as const, type: 'drone' as const, x: 188_000, alt: 2_000, vx: -68 },
      { label: 'PAD vs Ballistic (high)', spec: 'pad' as const, type: 'ballistic' as const, x: 310_000, alt: 92_000, vx: -1450 },
    ];

    const summary: string[] = [];
    for (const sc of scenarios) {
      let kills = 0;
      const runs = 12;
      const reasons: string[] = [];
      for (let i = 0; i < runs; i++) {
        const w = new SimWorld(1, 5000 + i * 31);
        const thr = w.spawnThreat(sc.type, sc.x + (i - 6) * 2_000, sc.alt, 'city_alpha', {
          vx: sc.vx,
          vy: sc.type === 'ballistic' ? -180 : 0,
        });
        for (let k = 0; k < 120 * 3; k++) w.step();
        const launched = w.launchInterceptor(sc.spec, thr.id, 1);
        if (!launched) { reasons.push('no-launch'); continue; }
        for (let k = 0; k < 120 * 110; k++) {
          w.step();
          if (!thr.alive || w.interceptors.every((m) => !m.alive)) break;
        }
        if (!thr.alive || thr.behaviour === 'falling') kills++;
        else if (w.shots[0]) reasons.push(`${w.shots[0].reason}(${Math.round(w.shots[0].missDistanceM)}m)`);
        else reasons.push('timeout');
      }
      const pct = Math.round((kills / runs) * 100);
      summary.push(`${sc.label}: ${kills}/${runs} (${pct}%)  [${reasons.slice(0, 3).join(', ')}]`);
    }
    console.log('\n[Balance Report]\n' + summary.join('\n'));
    for (const line of summary) {
      const m = /\((\d+)%\)/.exec(line);
      expect(Number(m?.[1] ?? 0), line).toBeGreaterThanOrEqual(50);
    }
  }, 30000);
});
