import { THREATS } from '../data/threats';
import type { ScoreBreakdown, ShotRecord, SiteState, ThreatEntity } from './types';

export function computeScore(
  sites: SiteState[],
  threats: ThreatEntity[],
  shots: ShotRecord[]
): ScoreBreakdown {
  let kills = 0;
  let damaged = 0;
  let leaks = 0;
  let killPoints = 0;
  let leakPenalty = 0;

  for (const t of threats) {
    const spec = THREATS[t.type];
    if (t.leaked) {
      leaks++;
      leakPenalty += spec.leakPenalty;
    } else if (!t.alive || t.behaviour === 'falling') {
      if (t.behaviour === 'falling') damaged++;
      else kills++;
      killPoints += spec.killScore;
    }
  }

  let savedAssetPoints = 0;
  for (const s of sites) {
    if (!s.destroyed) {
      savedAssetPoints += Math.round(s.valueScore * (s.hp / s.maxHp));
    }
  }

  let shotsFired = 0;
  let shotsHit = 0;
  let shotsMissed = 0;
  let interceptorCost = 0;
  for (const r of shots) {
    shotsFired++;
    interceptorCost += r.cost;
    if (r.result === 'hit' || r.result === 'damage') shotsHit++;
    else shotsMissed++;
  }

  const totalScore = Math.max(0, killPoints + savedAssetPoints - interceptorCost - leakPenalty);

  let grade: ScoreBreakdown['grade'] = 'D';
  const hitRate = shotsFired > 0 ? shotsHit / shotsFired : 0;
  if (leaks === 0 && hitRate >= 0.7 && savedAssetPoints > 6_500) grade = 'S';
  else if (leaks <= 1 && hitRate >= 0.5) grade = 'A';
  else if (leaks <= 2) grade = 'B';
  else if (leaks <= 4) grade = 'C';

  return {
    kills,
    damaged,
    leaks,
    shotsFired,
    shotsHit,
    shotsMissed,
    interceptorCost,
    killPoints,
    savedAssetPoints,
    leakPenalty,
    totalScore,
    grade,
  };
}
