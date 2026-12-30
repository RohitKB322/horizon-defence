import { SIM_CFG } from '../data/constants';
import { hasTerrainLineOfSight, type TerrainData } from './terrain';
import type { SiteState, ThreatEntity, TrackState } from './types';

/**
 * Maximum radar detection range in metres adjusted for target RCS:
 * maxRange ∝ RCS^0.25 (standard radar range equation scaling).
 */
export function radarEffectiveRangeM(baseRangeFor1m2: number, rcsM2: number): number {
  const safeRcs = Math.max(0.01, rcsM2);
  return baseRangeFor1m2 * Math.pow(safeRcs, 0.25);
}

/**
 * Evaluates whether a radar site currently sees a given target (position + RCS).
 */
export function radarSeesTarget(
  terrain: TerrainData,
  site: SiteState,
  targetX: number,
  targetY: number,
  targetRcsM2: number
): { visible: boolean; signal: number; distanceM: number } {
  if (!site.hasRadar || !site.radarOn || site.destroyed) {
    return { visible: false, signal: 0, distanceM: Infinity };
  }
  const rx = site.x;
  const ry = site.y + site.mastHeightM;
  const dx = targetX - rx;
  const dy = targetY - ry;
  const dist = Math.hypot(dx, dy);
  const maxRange = radarEffectiveRangeM(site.radarRangeM, targetRcsM2);
  if (dist > maxRange) {
    return { visible: false, signal: 0, distanceM: dist };
  }

  // Terrain masking + Earth curvature horizon drop
  const los = hasTerrainLineOfSight(terrain, rx, ry, targetX, targetY, SIM_CFG.RADAR_LOS_SAMPLES);
  if (!los) {
    return { visible: false, signal: 0, distanceM: dist };
  }

  // Signal strength falls off with range ratio
  const ratio = dist / Math.max(1, maxRange);
  const signal = Math.max(0.1, Math.min(1, 1 - ratio * ratio * 0.85));
  return { visible: true, signal, distanceM: dist };
}

/**
 * Updates radar sweep angles and all threat track states.
 * Returns events for newly detected / upgraded / lost tracks.
 */
export function updateRadarsAndTracks(
  terrain: TerrainData,
  sites: SiteState[],
  threats: ThreatEntity[],
  simTimeS: number,
  dt: number,
  onEvent: (kind: 'new' | 'state' | 'lost', threat: ThreatEntity, prev: TrackState) => void
): void {
  // Advance radar sweeps for visual scope sync
  for (const s of sites) {
    if (!s.hasRadar || !s.radarOn || s.destroyed) continue;
    const rate = s.radarKind === 'surveillance' ? 0.55 : s.radarKind === 'low_level' ? 1.4 : 1.0;
    s.sweepAngle = (s.sweepAngle + rate * dt) % (Math.PI * 2);
  }

  for (const threat of threats) {
    if (!threat.alive) continue;
    const tr = threat.track;
    const prevState = tr.state;

    let bestSignal = 0;
    let seen = false;
    for (const site of sites) {
      const check = radarSeesTarget(terrain, site, threat.x, threat.y, threat.rcsM2);
      if (check.visible && check.signal > bestSignal) {
        bestSignal = check.signal;
        seen = true;
      }
    }

    if (seen) {
      tr.signalStrength = bestSignal;
      tr.lastSeenTimeS = simTimeS;
      tr.lostFadeS = 0;
      tr.x = threat.x;
      tr.y = threat.y;
      tr.vx = threat.vx;
      tr.vy = threat.vy;
      tr.targetSiteId = threat.targetSiteId;
      tr.rcsEstimate = threat.rcsM2;

      if (tr.state === 'UNDETECTED') {
        tr.state = 'PLOT';
        tr.detectedTimeS = simTimeS;
        tr.trackedTimeS = 0;
        onEvent('new', threat, prevState);
      } else if (tr.state === 'LOST') {
        tr.state = 'TRACKED';
        tr.trackedTimeS = Math.max(tr.trackedTimeS, SIM_CFG.RADAR_TIME_TO_TRACK_S);
        onEvent('state', threat, prevState);
      } else {
        tr.trackedTimeS += dt * (0.7 + bestSignal * 0.8);
        if (tr.state === 'PLOT' && tr.trackedTimeS >= SIM_CFG.RADAR_TIME_TO_TRACK_S) {
          tr.state = 'TRACKED';
          onEvent('state', threat, prevState);
        } else if (tr.state === 'TRACKED' && tr.trackedTimeS >= SIM_CFG.RADAR_TIME_TO_IDENTIFY_S) {
          tr.state = 'IDENTIFIED';
          tr.typeKnown = true;
          onEvent('state', threat, prevState);
        }
      }

      // Compute approximate time to impact against target site
      const targetSite = sites.find((s) => s.id === threat.targetSiteId);
      if (targetSite) {
        const dist = Math.hypot(threat.x - targetSite.x, threat.y - targetSite.y);
        const speed = Math.max(40, Math.hypot(threat.vx, threat.vy));
        tr.timeToImpactS = dist / speed;
      } else {
        tr.timeToImpactS = threat.x / Math.max(50, -threat.vx);
      }
    } else {
      tr.signalStrength = 0;
      if (tr.state === 'PLOT' || tr.state === 'TRACKED' || tr.state === 'IDENTIFIED') {
        tr.state = 'LOST';
        tr.lostFadeS = 0;
        onEvent('lost', threat, prevState);
      } else if (tr.state === 'LOST') {
        tr.lostFadeS += dt;
        // Dead reckon last-known track slightly
        tr.x += tr.vx * dt * 0.4;
        tr.y = Math.max(40, tr.y + tr.vy * dt * 0.4);
        tr.timeToImpactS = Math.max(0, tr.timeToImpactS - dt);
      }
    }
  }
}
