import type { QualityLevel } from '../data/constants';

export interface SavedSettings {
  quality: QualityLevel;
  audioEnabled: boolean;
  autoSlomo: boolean;
  showRadarOverlay: boolean;
  nightMode: boolean;
  allowOrdersWhilePaused: boolean;
  bestScores: Record<number, number>;
}

const KEY = 'oth_defence_v1_settings';

const DEFAULTS: SavedSettings = {
  quality: 'medium',
  audioEnabled: true,
  autoSlomo: true,
  showRadarOverlay: true,
  nightMode: false,
  allowOrdersWhilePaused: true,
  bestScores: {},
};

export function loadSettings(): SavedSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS, bestScores: {} };
    const parsed = JSON.parse(raw) as Partial<SavedSettings>;
    return {
      ...DEFAULTS,
      ...parsed,
      bestScores: parsed.bestScores && typeof parsed.bestScores === 'object' ? parsed.bestScores : {},
    };
  } catch {
    return { ...DEFAULTS, bestScores: {} };
  }
}

export function saveSettings(settings: SavedSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors (private mode / sandboxed iframe)
  }
}
