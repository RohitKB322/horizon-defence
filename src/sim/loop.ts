import { DEFAULT_TIME_SPEED, WORLD } from '../data/constants';
import { SimWorld } from './world';

/**
 * Fixed-timestep accumulator wrapper around SimWorld.
 * Produces deterministic simulation steps and returns `alpha` [0, 1] for smooth interpolation.
 */
export class SimLoop {
  public world: SimWorld;
  public speedMultiplier: number = DEFAULT_TIME_SPEED;
  public paused = false;
  public autoSlomoActive = false;
  private accumulatorS = 0;

  constructor(world: SimWorld) {
    this.world = world;
  }

  public advance(realDtS: number): { steps: number; alpha: number } {
    if (this.paused || this.speedMultiplier <= 0) {
      return { steps: 0, alpha: 1 };
    }

    const clampedDt = Math.min(WORLD.MAX_ACCUM_DT, Math.max(0, realDtS));
    const effectiveScale = this.autoSlomoActive ? Math.min(this.speedMultiplier, 0.25) : this.speedMultiplier;
    this.accumulatorS += clampedDt * effectiveScale;

    let steps = 0;
    const maxSteps = 48; // safety cap per frame at 8x speed
    while (this.accumulatorS >= WORLD.FIXED_DT && steps < maxSteps) {
      this.world.step(WORLD.FIXED_DT);
      this.accumulatorS -= WORLD.FIXED_DT;
      steps++;
    }
    if (steps === maxSteps) {
      this.accumulatorS = 0;
    }

    return { steps, alpha: this.accumulatorS / WORLD.FIXED_DT };
  }
}
