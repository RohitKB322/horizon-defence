import { WORLD } from '../data/constants';
import { SeededRng } from './rng';

export interface TerrainData {
  samples: Float32Array;
  count: number;
  dx: number;
  maxHeightM: number;
}

function smoothNoise1D(x: number, perm: Uint16Array): number {
  const xi = Math.floor(x) & 255;
  const xf = x - Math.floor(x);
  const u = xf * xf * (3 - 2 * xf);
  const a = perm[xi] / 65535;
  const b = perm[(xi + 1) & 255] / 65535;
  return a + (b - a) * u;
}

function fbm1D(x: number, perm: Uint16Array, octaves: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise1D(x * freq, perm);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return value / norm;
}

function ridgeBump(xKm: number, centerKm: number, halfWidthKm: number, heightM: number): number {
  const d = (xKm - centerKm) / halfWidthKm;
  if (Math.abs(d) >= 1) return 0;
  const c = 1 - d * d;
  return heightM * c * c;
}

/**
 * Generates a realistic theatre heightmap:
 * - Friendly coastal plain / rolling hills (0–185 km)
 * - Forward sentinel ridge near 196 km (elevates gap-filler radar)
 * - Dramatic central mountain barrier (235–325 km, peaking ~2.8–3.3 km) that genuinely masks low-level radar
 * - Eastern highland valley & distant peaks (330–600 km)
 */
export function generateTerrain(seed: number): TerrainData {
  const rng = new SeededRng(seed ^ 0x51a7c3);
  const perm = new Uint16Array(256);
  for (let i = 0; i < 256; i++) perm[i] = Math.floor(rng.next() * 65536);

  const count = WORLD.TERRAIN_SAMPLES;
  const samples = new Float32Array(count);
  const dx = WORLD.WIDTH_M / (count - 1);

  const mainRidgeShift = rng.range(-10, 12);
  const mainRidgeHeight = rng.range(2_650, 3_350);
  const eastPeakShift = rng.range(-18, 18);

  let maxH = 0;
  for (let i = 0; i < count; i++) {
    const xM = i * dx;
    const xKm = xM / 1000;

    let h = 110 + 180 * fbm1D(xKm * 0.025 + 1.3, perm, 4);

    // Coastal dip near Westport city (x < 25 km)
    if (xKm < 24) {
      const t = Math.max(0, xKm / 24);
      h *= 0.22 + 0.78 * (t * t);
    }

    // Flatten slightly around friendly bases (25..180 km) for clean placement
    const basePlateau = Math.exp(-Math.pow((xKm - 102) / 62, 2));
    h = h * (1 - 0.52 * basePlateau) + 145 * basePlateau;

    // Gentle tactical ridge for gap-filler radar around 196 km
    h += ridgeBump(xKm, 196, 18, 620);

    // Central mountain range (radar masking wall!)
    h += ridgeBump(xKm, 268 + mainRidgeShift, 36, mainRidgeHeight);
    h += ridgeBump(xKm, 294 + mainRidgeShift, 22, mainRidgeHeight * 0.78);
    h += ridgeBump(xKm, 244 + mainRidgeShift, 18, mainRidgeHeight * 0.56);

    // Eastern hills and deep mountain backdrop
    h += ridgeBump(xKm, 398 + eastPeakShift, 44, 1_450);
    h += ridgeBump(xKm, 472 + eastPeakShift, 38, 1_950);
    h += ridgeBump(xKm, 558, 48, 2_250);

    // Fine rocky crag detail amplified on mountains
    const detail = fbm1D(xKm * 0.14 + 17.7, perm, 4) - 0.5;
    const mountainFactor = Math.min(1, h / 1200);
    h += detail * (120 + 680 * mountainFactor);

    // Keep friendly airbase/city strictly above sea level and smooth
    if (xKm > 24 && xKm < 178) {
      h = Math.max(55, Math.min(390, h));
    } else {
      h = Math.max(25, h);
    }

    samples[i] = h;
    if (h > maxH) maxH = h;
  }

  return { samples, count, dx, maxHeightM: maxH };
}

export function sampleTerrainHeight(terrain: TerrainData, xM: number): number {
  if (xM <= 0) return terrain.samples[0];
  if (xM >= WORLD.WIDTH_M) return terrain.samples[terrain.count - 1];
  const f = xM / terrain.dx;
  const i0 = Math.floor(f);
  const i1 = Math.min(terrain.count - 1, i0 + 1);
  const t = f - i0;
  return terrain.samples[i0] + (terrain.samples[i1] - terrain.samples[i0]) * t;
}

/**
 * Generates an atmospheric radar-horizon-adjusted height offset for raycasting.
 * From observer (x0, y0) to target (x1, y1), Earth curvature causes intervening ground
 * or the target itself to drop by d^2 / (2 * R_eff) relative to the tangent ray.
 */
export function earthHorizonDropM(distanceM: number): number {
  return (distanceM * distanceM) / (2 * WORLD.EARTH_RADIUS_EFF_M);
}

/**
 * Returns true if line of sight exists between observer (x0, y0) and target (x1, y1)
 * accounting for both terrain heightmap masking and Earth curvature drop (d² / 2R, R=8500km).
 */
export function hasTerrainLineOfSight(
  terrain: TerrainData,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  steps = 48
): boolean {
  const dx = x1 - x0;
  const distTotal = Math.abs(dx);
  if (distTotal < 200) return true;

  // Check Earth curvature line-of-sight horizon first
  const dropTotal = earthHorizonDropM(distTotal);
  const targetEffectiveY = y1 - dropTotal;
  // Quick reject if ray dips below observer's horizon tangent against flat sea level?
  // Wait: exact curved-earth LOS check along every intermediate point s in (0, 1):
  // In observer-tangent coordinates, ground height at distance d is terrain(x) - d²/(2R).
  for (let i = 1; i < steps; i++) {
    const s = i / steps;
    const x = x0 + dx * s;
    const d = distTotal * s;
    const rayY = y0 + (targetEffectiveY - y0) * s;
    const terrainEffectiveY = sampleTerrainHeight(terrain, x) - earthHorizonDropM(d);
    if (terrainEffectiveY > rayY) {
      return false;
    }
  }
  return true;
}

/**
 * Computes minimum visible altitude at x1 from observer (x0, y0) considering terrain & Earth curvature.
 * Used for drawing the crisp radar coverage & terrain-shadow overlay!
 */
export function minVisibleAltitudeAt(
  terrain: TerrainData,
  x0: number,
  y0: number,
  x1: number
): number {
  const dx = x1 - x0;
  const distTotal = Math.abs(dx);
  const groundAtTarget = sampleTerrainHeight(terrain, x1);
  if (distTotal < 250) return groundAtTarget;

  // Highest elevation angle (slope) blocked by any terrain point between x0 and x1
  let maxSlope = -Infinity;
  const steps = Math.min(80, Math.max(12, Math.round(distTotal / 6000)));
  for (let i = 1; i < steps; i++) {
    const s = i / steps;
    const d = distTotal * s;
    const x = x0 + dx * s;
    const tEff = sampleTerrainHeight(terrain, x) - earthHorizonDropM(d);
    const slope = (tEff - y0) / d;
    if (slope > maxSlope) maxSlope = slope;
  }

  // Horizon floor due to tangent at sea level (cannot see behind Earth curve below tangent)
  const tangentSlope = maxSlope === -Infinity ? -Math.sqrt(2 * y0 / WORLD.EARTH_RADIUS_EFF_M) : maxSlope;
  const minEffectiveY = y0 + tangentSlope * distTotal;
  const minActualY = minEffectiveY + earthHorizonDropM(distTotal);
  return Math.max(groundAtTarget, minActualY);
}
