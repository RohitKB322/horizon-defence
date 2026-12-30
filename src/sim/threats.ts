import { WORLD } from '../data/constants';
import { THREATS } from '../data/threats';
import { dragForce } from './atmosphere';
import { sampleTerrainHeight, type TerrainData } from './terrain';
import type { SiteState, ThreatEntity } from './types';

export interface ThreatStepResult {
  impactedSiteId: string | null;
  hitGround: boolean;
  exitedWorld: boolean;
  releaseWeapon?: 'bomb' | 'decoy' | 'arm';
  dropCountermeasure?: boolean;
}

/**
 * Steps a single threat entity by `dt`. Handles:
 * - Strike jet ingress -> bomb release -> half loop + roll (-1 -> 1) -> egress (section 11B)
 * - Attack helicopters hugging terrain & popping up behind hills
 * - Cruise missiles hugging terrain AGL
 * - Ballistic missiles arcing above 100 km with fast reentry & decoys
 * - Anti-radiation missiles homing on nearest emitting radar (lose lock if switched off!)
 * - Damaged aircraft tumbling realistically under gravity & drag
 */
export function stepThreat(
  t: ThreatEntity,
  terrain: TerrainData,
  sites: SiteState[],
  dt: number,
  nearestThreateningMissileDistM: number
): ThreatStepResult {
  t.prevX = t.x;
  t.prevY = t.y;
  t.ageS += dt;
  t.phaseAngle += dt * (t.type === 'helicopter' ? 28 : 4);
  if (t.countermeasureCooldownS > 0) t.countermeasureCooldownS -= dt;
  if (t.evadeCooldownS > 0) t.evadeCooldownS -= dt;

  const spec = THREATS[t.type];
  const groundY = sampleTerrainHeight(terrain, t.x);
  const targetSite = sites.find((s) => s.id === t.targetSiteId && !s.destroyed)
    ?? sites.find((s) => !s.destroyed)
    ?? sites[0];

  const result: ThreatStepResult = {
    impactedSiteId: null,
    hitGround: false,
    exitedWorld: false,
  };

  // Damaged/falling aircraft tumbles out of control under gravity & drag
  if (t.behaviour === 'falling') {
    const speed = Math.hypot(t.vx, t.vy);
    const fDrag = dragForce(speed, t.y, 0.45, spec.refAreaM2);
    const aDrag = fDrag / Math.max(10, t.massKg);
    if (speed > 0.1) {
      t.vx -= (t.vx / speed) * aDrag * dt;
      t.vy -= (t.vy / speed) * aDrag * dt;
    }
    t.vy -= WORLD.GRAVITY * dt;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    t.heading += dt * (t.roll >= 0 ? 1.8 : -1.8);
    if (t.y <= groundY) {
      t.y = groundY;
      result.hitGround = true;
    }
    return result;
  }

  // Ballistic missile / decoy: pure ballistic gravity + atmospheric reentry drag
  if (t.type === 'ballistic' || t.type === 'decoy') {
    const speed = Math.hypot(t.vx, t.vy);
    const fDrag = dragForce(speed, t.y, spec.dragCoeff, spec.refAreaM2);
    const aDrag = fDrag / Math.max(10, t.massKg);
    if (speed > 0.1) {
      t.vx -= (t.vx / speed) * aDrag * dt;
      t.vy -= (t.vy / speed) * aDrag * dt;
    }
    t.vy -= WORLD.GRAVITY * dt;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    if (speed > 20) t.heading = Math.atan2(t.vy, t.vx);
    t.roll = -1;

    // Release RV decoy near apogee / start of reentry if flagged
    if (t.type === 'ballistic' && !t.decoyReleased && t.y > 72_000 && t.vy < 45 && t.ageS > 6) {
      t.decoyReleased = true;
      result.releaseWeapon = 'decoy';
    }

    if (t.y <= groundY + 12) {
      t.y = groundY;
      result.hitGround = true;
      if (targetSite && Math.abs(t.x - targetSite.x) < 16_000) {
        result.impactedSiteId = targetSite.id;
      }
    }
    return result;
  }

  // Released guided bomb falls with gravity + drag and mild steering toward target site
  if (t.type === 'bomb') {
    const speed = Math.hypot(t.vx, t.vy);
    const fDrag = dragForce(speed, t.y, spec.dragCoeff, spec.refAreaM2);
    const aDrag = fDrag / Math.max(10, t.massKg);
    if (speed > 0.1) {
      t.vx -= (t.vx / speed) * aDrag * dt;
      t.vy -= (t.vy / speed) * aDrag * dt;
    }
    t.vy -= WORLD.GRAVITY * dt;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    if (speed > 5) t.heading = Math.atan2(t.vy, t.vx);
    t.roll = -1;
    if (t.y <= groundY + 10) {
      t.y = groundY;
      result.hitGround = true;
      if (targetSite && Math.abs(t.x - targetSite.x) < 12_000) {
        result.impactedSiteId = targetSite.id;
      }
    }
    return result;
  }

  // Anti-radiation missile: homes on nearest emitting radar; drifts blind if all radars are OFF!
  if (t.type === 'arm') {
    const emittingRadars = sites.filter((s) => s.hasRadar && s.radarOn && !s.destroyed);
    let targetX = t.x + t.vx * 10;
    let targetY = Math.max(groundY + 50, t.y + t.vy * 10);
    if (emittingRadars.length > 0) {
      let best = emittingRadars[0];
      let bestD = Infinity;
      for (const r of emittingRadars) {
        const d = Math.hypot(r.x - t.x, r.y - t.y);
        if (d < bestD) {
          bestD = d;
          best = r;
        }
      }
      t.targetSiteId = best.id;
      targetX = best.x;
      targetY = best.y + best.mastHeightM;
    }
    const desired = Math.atan2(targetY - t.y, targetX - t.x);
    const speed = Math.max(spec.cruiseSpeedMS, Math.hypot(t.vx, t.vy));
    let diff = desired - t.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const maxTurn = (spec.maxG * WORLD.GRAVITY) / Math.max(80, speed);
    t.heading += Math.max(-maxTurn * dt, Math.min(maxTurn * dt, diff * 2.5 * dt));
    t.vx = Math.cos(t.heading) * speed;
    t.vy = Math.sin(t.heading) * speed;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    t.roll = t.vx < 0 ? -1 : 1;

    if (t.y <= groundY + 12) {
      t.y = groundY;
      result.hitGround = true;
      if (targetSite && Math.abs(t.x - targetSite.x) < 4_000) {
        result.impactedSiteId = targetSite.id;
      }
    }
    return result;
  }

  // Strike Jet attack run (Section 11B: ingress left, release bomb, half loop + roll -1 -> +1, egress right!)
  if (t.type === 'jet') {
    const speed = spec.cruiseSpeedMS;
    if (t.behaviour === 'ingress') {
      t.roll = -1;
      // Drop chaff/flares & jink slightly if an interceptor is closing
      if (nearestThreateningMissileDistM < 18_000 && t.countermeasureCooldownS <= 0) {
        result.dropCountermeasure = true;
        t.countermeasureCooldownS = 4.2;
      }
      const evadeY = nearestThreateningMissileDistM < 16_000 ? Math.sin(t.ageS * 1.9) * 52 : 0;
      const desiredY = Math.max(groundY + 1_200, t.targetAltM);
      const vyTarget = Math.max(-85, Math.min(85, (desiredY - t.y) * 0.25 + evadeY));
      t.vx = -Math.sqrt(Math.max(10_000, speed * speed - vyTarget * vyTarget));
      t.vy = vyTarget;
      t.heading = Math.atan2(t.vy, t.vx);

      // Release bomb at standoff distance before target site
      if (!t.weaponReleased && targetSite && t.x - targetSite.x < 11_500 && t.x > targetSite.x) {
        t.weaponReleased = true;
        result.releaseWeapon = 'bomb';
        t.behaviour = 'attack_loop';
        t.attackLoopProgress = 0;
      }
    } else if (t.behaviour === 'attack_loop') {
      // Smooth upward half-loop from heading π -> 0 over ~6 s, then roll -1 -> +1 over ~1 s
      t.attackLoopProgress += dt / 6.2;
      const p = Math.min(1, t.attackLoopProgress);
      // Loop goes UP and right: heading transitions smoothly from π (left) through π/2 (straight up) to 0 (right)
      t.heading = Math.PI - p * Math.PI;
      const loopSpeed = speed * (1 - 0.14 * Math.sin(p * Math.PI));
      t.vx = Math.cos(t.heading) * loopSpeed;
      t.vy = Math.sin(t.heading) * loopSpeed;
      // Roll flips -1 -> +1 over last ~1s of loop
      const rollP = Math.max(0, Math.min(1, (p - 0.72) / 0.28));
      t.roll = -1 + 2 * rollP;
      if (p >= 1) {
        t.behaviour = 'egress';
        t.roll = 1;
        t.heading = 0;
      }
    } else if (t.behaviour === 'egress') {
      t.roll = 1;
      const desiredY = Math.max(groundY + 2_000, t.targetAltM + 1_800);
      const vyTarget = Math.max(-70, Math.min(70, (desiredY - t.y) * 0.22));
      t.vx = Math.sqrt(Math.max(10_000, (speed * 1.12) ** 2 - vyTarget * vyTarget));
      t.vy = vyTarget;
      t.heading = Math.atan2(t.vy, t.vx);
      if (t.x > WORLD.WIDTH_M + 2_000) {
        result.exitedWorld = true;
      }
    }

    t.x += t.vx * dt;
    t.y = Math.max(groundY + 90, t.y + t.vy * dt);
    return result;
  }

  // Heavy Bomber: steady high altitude, releases standoff cruise missile
  if (t.type === 'bomber') {
    const speed = spec.cruiseSpeedMS;
    t.vx = -speed;
    t.vy = Math.max(-20, Math.min(20, (t.targetAltM - t.y) * 0.1));
    t.heading = Math.atan2(t.vy, t.vx);
    t.roll = -1;
    t.x += t.vx * dt;
    t.y = Math.max(groundY + 1_200, t.y + t.vy * dt);

    if (!t.weaponReleased && targetSite && t.x < 395_000) {
      t.weaponReleased = true;
      result.releaseWeapon = 'arm';
    }
    if (t.x < (targetSite?.x ?? 25_000)) {
      result.impactedSiteId = targetSite?.id ?? null;
      result.hitGround = true;
    }
    return result;
  }

  // Attack Helicopter: hugs terrain low, pops up when close to ridgeline or target
  if (t.type === 'helicopter') {
    const speed = spec.cruiseSpeedMS;
    const terrainAhead = sampleTerrainHeight(terrain, t.x - 1_500);
    const maxGround = Math.max(groundY, terrainAhead);
    const popUp = targetSite && Math.abs(t.x - targetSite.x) < 42_000 ? 180 : 0;
    const targetY = maxGround + t.targetAltM * 0.4 + popUp + Math.sin(t.ageS * 0.8) * 35;
    t.vy = Math.max(-26, Math.min(26, (targetY - t.y) * 0.7));
    t.vx = -Math.sqrt(Math.max(100, speed * speed - t.vy * t.vy));
    t.heading = Math.atan2(t.vy, t.vx);
    t.roll = -1;
    t.x += t.vx * dt;
    t.y = Math.max(groundY + 45, t.y + t.vy * dt);

    if (targetSite && Math.abs(t.x - targetSite.x) < 2_500) {
      result.impactedSiteId = targetSite.id;
    }
    return result;
  }

  // Cruise missile: hugs terrain contour smoothly
  if (t.type === 'cruise') {
    const speed = spec.cruiseSpeedMS;
    const lookAhead = Math.max(
      sampleTerrainHeight(terrain, t.x - 1_200),
      sampleTerrainHeight(terrain, t.x - 2_800),
      sampleTerrainHeight(terrain, t.x - 4_500)
    );
    const desiredY = Math.max(groundY, lookAhead) + Math.max(140, t.targetAltM);
    t.vy = Math.max(-68, Math.min(68, (desiredY - t.y) * 1.15));
    t.vx = -Math.sqrt(Math.max(10_000, speed * speed - t.vy * t.vy));
    t.heading = Math.atan2(t.vy, t.vx);
    t.roll = -1;
    t.x += t.vx * dt;
    t.y = Math.max(groundY + 35, t.y + t.vy * dt);

    if (targetSite && Math.abs(t.x - targetSite.x) < 2_200) {
      result.impactedSiteId = targetSite.id;
    }
    return result;
  }

  // Drone swarm: slow steady flight toward target
  const speed = spec.cruiseSpeedMS;
  t.vx = -speed;
  const desiredY = Math.max(groundY + 220, t.targetAltM + Math.sin(t.ageS * 1.1 + t.trackId) * 90);
  t.vy = Math.max(-22, Math.min(22, (desiredY - t.y) * 0.45));
  t.heading = Math.atan2(t.vy, t.vx);
  t.roll = -1;
  t.x += t.vx * dt;
  t.y = Math.max(groundY + 80, t.y + t.vy * dt);

  if (targetSite && Math.abs(t.x - targetSite.x) < 2_200) {
    result.impactedSiteId = targetSite.id;
  }
  return result;
}
