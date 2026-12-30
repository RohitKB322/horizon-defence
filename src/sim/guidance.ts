import type { Vec2 } from './types';

/**
 * Predicts linear intercept point using iterative time-of-flight estimate.
 */
export function predictInterceptPoint(
  ix: number,
  iy: number,
  interceptorAvgSpeedMS: number,
  tx: number,
  ty: number,
  tvx: number,
  tvy: number,
  maxLeadTimeS = 180
): { point: Vec2; tti: number } {
  const speed = Math.max(120, interceptorAvgSpeedMS);
  const dx0 = tx - ix;
  const dy0 = ty - iy;
  let t = Math.min(maxLeadTimeS, Math.hypot(dx0, dy0) / speed);

  // 4 fixed-point iterations converge rapidly
  for (let k = 0; k < 4; k++) {
    const px = tx + tvx * t;
    const py = ty + tvy * t;
    const dist = Math.hypot(px - ix, py - iy);
    t = Math.max(0.05, Math.min(maxLeadTimeS, dist / speed));
  }

  return {
    point: {
      x: tx + tvx * t,
      y: Math.max(40, ty + tvy * t),
    },
    tti: t,
  };
}

/**
 * Computes line-of-sight angle rate λ̇ (rad/s) between interceptor and target.
 */
export function lineOfSightRate(
  ix: number,
  iy: number,
  ivx: number,
  ivy: number,
  tx: number,
  ty: number,
  tvx: number,
  tvy: number
): { losRate: number; closingSpeed: number; range: number; losAngle: number } {
  const rx = tx - ix;
  const ry = ty - iy;
  const rangeSq = rx * rx + ry * ry;
  const range = Math.sqrt(rangeSq);
  const losAngle = Math.atan2(ry, rx);

  if (range < 1e-3) {
    return { losRate: 0, closingSpeed: 0, range: 0, losAngle };
  }

  const rvx = tvx - ivx;
  const rvy = tvy - ivy;
  // λ̇ = (r × v_rel) / |r|²
  const losRate = (rx * rvy - ry * rvx) / rangeSq;
  // Closing speed Vc = - (r · v_rel) / |r|
  const closingSpeed = -(rx * rvx + ry * rvy) / range;

  return { losRate, closingSpeed, range, losAngle };
}

/**
 * True Proportional Navigation lateral acceleration command (m/s²),
 * perpendicular to the missile velocity vector.
 */
export function proportionalNavigationAccel(
  ix: number,
  iy: number,
  ivx: number,
  ivy: number,
  tx: number,
  ty: number,
  tvx: number,
  tvy: number,
  navGain: number,
  maxLateralAccelMS2: number
): { ax: number; ay: number; losRate: number; closingSpeed: number; range: number } {
  const { losRate, closingSpeed, range } = lineOfSightRate(ix, iy, ivx, ivy, tx, ty, tvx, tvy);
  const speed = Math.hypot(ivx, ivy);
  if (speed < 10 || range < 1) {
    return { ax: 0, ay: 0, losRate, closingSpeed, range };
  }

  // Use effective closing speed clamped positively so tail-chases stay stable
  const vc = Math.max(speed * 0.45, closingSpeed);
  let aCmd = navGain * vc * losRate;
  if (aCmd > maxLateralAccelMS2) aCmd = maxLateralAccelMS2;
  if (aCmd < -maxLateralAccelMS2) aCmd = -maxLateralAccelMS2;

  // Unit vector perpendicular to missile velocity (+90 deg = left/CCW)
  const ux = -ivy / speed;
  const uy = ivx / speed;

  return {
    ax: ux * aCmd,
    ay: uy * aCmd,
    losRate,
    closingSpeed,
    range,
  };
}

export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleDiff(target: number, current: number): number {
  return normalizeAngle(target - current);
}
