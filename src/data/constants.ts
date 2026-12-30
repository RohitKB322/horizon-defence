export const WORLD = {
  WIDTH_M: 600_000,
  HEIGHT_M: 150_000,
  FIXED_DT: 1 / 120,
  MAX_ACCUM_DT: 0.25,
  TERRAIN_SAMPLES: 601,
  EARTH_RADIUS_EFF_M: 8_500_000, // 4/3 Earth model for radar horizon
  EARTH_VISUAL_RADIUS_M: 6_371_000,
  GRAVITY: 9.80665,
  RHO_SEA_LEVEL: 1.225,
  SCALE_HEIGHT_M: 8_500,
  SPEED_OF_SOUND_SL: 340.29,
  SOUND_SPEED_M_S: 343,
  SPACE_ALT_M: 85_000,
  THIN_TRAIL_ALT_M: 40_000,
  MESOSPHERE_ALT_M: 50_000,
  STRATOSPHERE_ALT_M: 12_000,
} as const;

export const ATMOSPHERE_LAYERS = [
  { name: 'Troposphere', short: 'TROP', minAlt: 0, maxAlt: 12_000 },
  { name: 'Stratosphere', short: 'STRAT', minAlt: 12_000, maxAlt: 50_000 },
  { name: 'Mesosphere', short: 'MESO', minAlt: 50_000, maxAlt: 85_000 },
  { name: 'Space', short: 'SPACE', minAlt: 85_000, maxAlt: 150_000 },
] as const;

export const CAMERA_CFG = {
  MIN_ZOOM: 0.0014, // full theatre overview
  MAX_ZOOM: 4.5, // crisp close-up inspection zoom
  DEFAULT_OVERVIEW_MARGIN: 0.04,
  INERTIA_DAMPING: 6.5,
  FOLLOW_SMOOTH_TIME: 0.18,
  FOLLOW_LOOKAHEAD_S: 0.35,
  FOLLOW_MIN_ZOOM: 0.045,
  FOLLOW_DEFAULT_ZOOM: 0.45,
  INSPECT_SPRITE_PX: 135, // target on-screen hero length when pressing INSPECT / FOLLOW
  LAUNCH_SHOWCASE_S: 2.1, // watch the launcher fire up close before riding the missile!
  POST_HIT_HOLD_S: 4.0, // keep tracking explosion & tumbling broken debris after impact!
  CINEMATIC_PADDING: 1.5,
  MIN_ICON_SIZE_PX: 26,
  SPRITE_SWAP_PX: 14,
  SHAKE_LAUNCH: 0.55,
  SHAKE_DETONATE: 1.15,
  SHAKE_DECAY: 4.2,
} as const;

export const TIME_SPEEDS = [0, 0.25, 1, 3, 8] as const;
export const DEFAULT_TIME_SPEED = 3;
export const AUTO_SLOMO_WINDOW_S = 2.0;
export const AUTO_SLOMO_SCALE = 0.25;

export const SIM_CFG = {
  DEFAULT_SEED: 20261230,
  MAX_SIM_EVENTS_PER_TICK: 64,
  SELF_DESTRUCT_TIME_NO_TRACK_S: 14,
  SELF_DESTRUCT_MIN_SPEED_M_S: 110,
  SELF_DESTRUCT_MAX_FLIGHT_EXTRA_S: 18,
  PREDICT_DT: 1 / 15,
  PREDICT_MAX_STEPS: 1800,
  RADAR_LOS_SAMPLES: 48,
  RADAR_DETECT_RATE_PLOT: 0.85,
  RADAR_TIME_TO_TRACK_S: 2.2,
  RADAR_TIME_TO_IDENTIFY_S: 5.5,
  RADAR_TRACK_LOST_FADE_S: 12.0,
  SALVO_SIZE_MAX: 2,
  DEBRIS_MAX_LIFE_S: 9.0,
} as const;

export type QualityLevel = 'low' | 'medium' | 'high';

export const QUALITY_BUDGETS: Record<
  QualityLevel,
  { maxParticles: number; maxTrailPoints: number; cloudCount: number; starCount: number; dprCap: number }
> = {
  low: { maxParticles: 900, maxTrailPoints: 60, cloudCount: 22, starCount: 140, dprCap: 1.0 },
  medium: { maxParticles: 2000, maxTrailPoints: 110, cloudCount: 42, starCount: 260, dprCap: 1.5 },
  high: { maxParticles: 3400, maxTrailPoints: 160, cloudCount: 65, starCount: 420, dprCap: 2.0 },
};
