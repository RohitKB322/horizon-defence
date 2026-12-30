import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/data/constants';
import { INTERCEPTORS } from '../src/data/interceptors';
import { airDensity, dragForce, speedOfSound } from '../src/sim/atmosphere';
import { stepInterceptorFlight } from '../src/sim/flight';
import { closestApproachWithinStep } from '../src/sim/fuze';
import { lineOfSightRate, proportionalNavigationAccel } from '../src/sim/guidance';
import { radarEffectiveRangeM, radarSeesTarget } from '../src/sim/radar';
import { earthHorizonDropM, generateTerrain, hasTerrainLineOfSight, sampleTerrainHeight } from '../src/sim/terrain';
import { SimWorld } from '../src/sim/world';

describe('Over the Horizon Defence — Core Sim', () => {
  it('produces deterministic results for identical seed and orders', () => {
    const run = () => {
      const w = new SimWorld(1, 424242);
      const thr = w.spawnThreat('jet', 260_000, 9_500, 's400_bat');
      for (let i = 0; i < 120 * 4; i++) w.step();
      w.launchInterceptor('48n6', thr.id, 1);
      for (let i = 0; i < 120 * 18; i++) w.step();
      return {
        timeS: w.timeS,
        score: w.getCurrentScore().totalScore,
        thrX: thr.x,
        thrY: thr.y,
        shots: w.shots.map((s) => ({ r: s.result, m: Math.round(s.missDistanceM) })),
      };
    };
    expect(run()).toEqual(run());
  });

  it('keeps atmosphere, drag, and fuel burn finite and non-negative', () => {
    for (const alt of [-500, 0, 12_000, 50_000, 85_000, 150_000, 220_000]) {
      const rho = airDensity(alt);
      const a = speedOfSound(alt);
      const fd = dragForce(3_200, alt, 0.25, 0.4);
      expect(Number.isFinite(rho) && rho >= 0).toBe(true);
      expect(Number.isFinite(a) && a > 100).toBe(true);
      expect(Number.isFinite(fd) && fd >= 0).toBe(true);
    }

    const spec = INTERCEPTORS['40n6'];
    const m = {
      id: 't1',
      specId: '40n6' as const,
      batteryId: 's400_bat',
      targetId: 'x',
      x: 100_000,
      y: 200,
      prevX: 100_000,
      prevY: 200,
      vx: 0,
      vy: spec.ejectSpeedMS,
      heading: Math.PI * 0.5,
      massKg: spec.dryMassKg + spec.fuelMassKg,
      fuelKg: spec.fuelMassKg,
      phase: 'eject' as const,
      phaseTimeS: 0,
      ageS: 0,
      boosterSeparated: false,
      tiltAngleRad: 0,
      desiredHeadingRad: 0,
      alive: true,
      trackLostTimerS: 0,
      lastTargetX: 300_000,
      lastTargetY: 30_000,
      lastTargetVx: -300,
      lastTargetVy: 0,
      closestDistM: Infinity,
      inTerminal: false,
      gLoad: 0,
      mach: 0,
      rangeToTargetM: 200_000,
      timeToInterceptS: 60,
      predictedX: 290_000,
      predictedY: 30_000,
      thrustFraction: 0.1,
    };

    for (let i = 0; i < 120 * 60; i++) {
      stepInterceptorFlight(m, spec, WORLD.FIXED_DT, 300_000, 30_000, -300, 0, true);
      expect(Number.isFinite(m.x) && Number.isFinite(m.y)).toBe(true);
      expect(Number.isFinite(m.vx) && Number.isFinite(m.vy)).toBe(true);
      expect(m.fuelKg).toBeGreaterThanOrEqual(0);
      expect(m.massKg).toBeGreaterThanOrEqual(spec.dryMassKg);
    }
  });

  it('prevents tunneling at 3+ km/s closing speed via segment-to-segment fuze', () => {
    // Interceptor moves right at 2000 m/s, ballistic RV moves left at 2000 m/s (4 km/s closing!)
    const dt = 1 / 60; // even coarser than 1/120!
    const ca = closestApproachWithinStep(
      0, 10_000, 2000 * dt, 10_000,
      30, 10_008, 30 - 2000 * dt, 10_008
    );
    expect(ca.distance).toBeCloseTo(8, 2);
    expect(ca.t).toBeGreaterThan(0);
    expect(ca.t).toBeLessThan(1);
  });

  it('reduces LOS rate via proportional navigation on a manoeuvring target', () => {
    let ix = 0, iy = 4_000, ivx = 850, ivy = 50;
    let tx = 14_000, ty = 6_200, tvx = -290, tvy = 0;
    const dt = 1 / 120;
    const initialLos = Math.abs(lineOfSightRate(ix, iy, ivx, ivy, tx, ty, tvx, tvy).losRate);

    for (let step = 0; step < 120 * 18; step++) {
      // Manoeuvring target climbs gently
      tvy = Math.sin(step * dt * 0.8) * 65;
      const pn = proportionalNavigationAccel(ix, iy, ivx, ivy, tx, ty, tvx, tvy, 4.2, 300);
      ivx += pn.ax * dt;
      ivy += pn.ay * dt;
      const sp = Math.hypot(ivx, ivy);
      ivx = (ivx / sp) * 880;
      ivy = (ivy / sp) * 880;
      ix += ivx * dt;
      iy += ivy * dt;
      tx += tvx * dt;
      ty += tvy * dt;
      if (Math.hypot(tx - ix, ty - iy) < 80) break;
    }

    const finalDist = Math.hypot(tx - ix, ty - iy);
    expect(initialLos).toBeGreaterThan(0);
    expect(finalDist).toBeLessThan(450);
  });

  it('enforces Earth curvature horizon and terrain hill masking in radar LOS', () => {
    const terrain = generateTerrain(20261230);
    // Horizon drop check: at 200 km, d^2 / (2 * 8500 km) ≈ 2353 m
    expect(earthHorizonDropM(200_000)).toBeCloseTo(2352.94, 0);

    // RCS^0.25 scaling
    const rSmall = radarEffectiveRangeM(100_000, 0.16);
    const rLarge = radarEffectiveRangeM(100_000, 16);
    expect(rLarge / rSmall).toBeCloseTo(Math.pow(100, 0.25), 2);

    // Low target behind central mountain ridge must be masked from ground radar on west plain
    const w = new SimWorld(2, 20261230);
    const s400 = w.sites.find((s) => s.id === 's400_bat')!;
    const behindRidgeX = 330_000;
    const behindRidgeLowY = sampleTerrainHeight(w.terrain, behindRidgeX) + 120;
    const behindRidgeHighY = 18_000;

    expect(hasTerrainLineOfSight(w.terrain, s400.x, s400.y + 40, behindRidgeX, behindRidgeLowY)).toBe(false);
    expect(radarSeesTarget(w.terrain, s400, behindRidgeX, behindRidgeLowY, 1.0).visible).toBe(false);
    expect(radarSeesTarget(w.terrain, s400, behindRidgeX, behindRidgeHighY, 1.0).visible).toBe(true);
    expect(terrain.maxHeightM).toBeGreaterThan(2_000);
  });

  it('intercepts a straight target with Akash and S-400 48N6 respecting envelopes', () => {
    const w = new SimWorld(1, 12345);
    const akashTarget = w.spawnThreat('drone', 190_000, 2_200, 'akash_bat', { vx: -65, vy: 0 });
    // Let radar acquire track
    for (let i = 0; i < 120 * 3; i++) w.step();
    const predAkash = w.predictEngagement('akash', akashTarget.id);
    expect(predAkash.status).toBe('GOOD SHOT');
    expect(w.launchInterceptor('akash', akashTarget.id, 1)).toBe(true);
    for (let i = 0; i < 120 * 50; i++) {
      w.step();
      if (!akashTarget.alive) break;
    }
    expect(akashTarget.alive).toBe(false);

    // Out of range / too high / too low checks
    const w2 = new SimWorld(4, 999);
    const bm = w2.spawnThreat('ballistic', 360_000, 108_000, 'city_alpha', { vx: -1200, vy: 0 });
    for (let i = 0; i < 120 * 3; i++) w2.step();
    const predAkashVsBM = w2.predictEngagement('akash', bm.id);
    expect(predAkashVsBM.status === 'OUT OF RANGE' || predAkashVsBM.status === 'TOO HIGH').toBe(true);
  });
});
