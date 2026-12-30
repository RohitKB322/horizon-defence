/**
 * Exact segment-to-segment closest approach between two moving entities during [0, dt].
 * Prevents tunneling even at 3+ km/s closing speed!
 *
 * Entity A moves linearly from (ax0, ay0) to (ax1, ay1).
 * Entity B moves linearly from (bx0, by0) to (bx1, by1).
 * Returns minimum separation distance, normalized time t in [0, 1], and contact midpoint.
 */
export function closestApproachWithinStep(
  ax0: number,
  ay0: number,
  ax1: number,
  ay1: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number
): { distance: number; t: number; ax: number; ay: number; bx: number; by: number } {
  const rx0 = ax0 - bx0;
  const ry0 = ay0 - by0;
  const dvx = (ax1 - ax0) - (bx1 - bx0);
  const dvy = (ay1 - ay0) - (by1 - by0);
  const denom = dvx * dvx + dvy * dvy;

  let t = 0;
  if (denom > 1e-12) {
    t = -(rx0 * dvx + ry0 * dvy) / denom;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }

  const ax = ax0 + (ax1 - ax0) * t;
  const ay = ay0 + (ay1 - ay0) * t;
  const bx = bx0 + (bx1 - bx0) * t;
  const by = by0 + (by1 - by0) * t;
  const dx = ax - bx;
  const dy = ay - by;
  const distance = Math.sqrt(dx * dx + dy * dy);

  return { distance, t, ax, ay, bx, by };
}
