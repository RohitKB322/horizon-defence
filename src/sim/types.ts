import type { InterceptorId } from '../data/interceptors';
import type { ThreatType } from '../data/threats';

export type TrackState = 'UNDETECTED' | 'PLOT' | 'TRACKED' | 'IDENTIFIED' | 'LOST';

export type BatteryState = 'READY' | 'LAUNCHING' | 'RELOADING' | 'EMPTY' | 'DESTROYED';

export type InterceptorPhase = 'eject' | 'tilt' | 'boost' | 'sustain' | 'coast';

export type ShotStatus =
  | 'GOOD SHOT'
  | 'MARGINAL'
  | 'OUT OF RANGE'
  | 'TOO LOW'
  | 'TOO HIGH'
  | 'NO TRACK'
  | 'NO CHANNEL'
  | 'EMPTY'
  | 'RELOADING';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SiteState {
  id: string;
  name: string;
  kind: 'city' | 'command' | 'airbase' | 'radar' | 'battery';
  x: number;
  y: number; // ground elevation at x
  mastHeightM: number;
  hp: number;
  maxHp: number;
  valueScore: number;
  destroyed: boolean;
  // Radar properties
  hasRadar: boolean;
  radarOn: boolean;
  radarRangeM: number;
  radarKind?: 'surveillance' | 'fire_control' | 'low_level';
  sweepAngle: number;
  // Battery properties
  isBattery: boolean;
  batteryState: BatteryState;
  availableInterceptors: InterceptorId[];
  fireChannelsTotal: number;
  fireChannelsUsed: number;
  reloadTimers: Record<string, number>;
  salvoQueue: Array<{
    interceptorId: InterceptorId;
    targetId: string;
    delayS: number;
  }>;
  spriteKey?: string;
}

export interface TrackInfo {
  id: number;
  threatId: string;
  state: TrackState;
  detectedTimeS: number;
  trackedTimeS: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  lastSeenTimeS: number;
  lostFadeS: number;
  signalStrength: number; // 0..1
  timeToImpactS: number;
  targetSiteId: string | null;
  typeKnown: boolean;
  threatType: ThreatType;
  rcsEstimate: number;
}

export type ThreatBehaviourState =
  | 'ingress'
  | 'evade'
  | 'attack_loop'
  | 'egress'
  | 'popup'
  | 'reentry'
  | 'falling'
  | 'dead';

export interface ThreatEntity {
  id: string;
  trackId: number;
  type: ThreatType;
  spriteKey?: string;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  heading: number; // rad, 0 = right, π = left
  roll: number; // -1..+1 (section 11B: heading π & roll -1 = upright left)
  hp: number;
  maxHp: number;
  rcsM2: number;
  lengthM: number;
  massKg: number;
  targetSiteId: string;
  behaviour: ThreatBehaviourState;
  stateTimer: number;
  weaponReleased: boolean;
  decoyReleased: boolean;
  countermeasureCooldownS: number;
  evadeCooldownS: number;
  damageSmoke: boolean;
  alive: boolean;
  leaked: boolean;
  ageS: number;
  phaseAngle: number; // for rotor / bobbing animation
  targetAltM: number;
  attackLoopProgress: number; // 0..1
  targetRoll: number;
  hitPosLocalX?: number;
  hitPosLocalY?: number;
  // Track state mirrors from radar
  track: TrackInfo;
}

export interface InterceptorEntity {
  id: string;
  specId: InterceptorId;
  batteryId: string;
  targetId: string;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  heading: number; // rad
  massKg: number;
  fuelKg: number;
  phase: InterceptorPhase;
  phaseTimeS: number;
  ageS: number;
  boosterSeparated: boolean;
  tiltAngleRad: number;
  desiredHeadingRad: number;
  alive: boolean;
  trackLostTimerS: number;
  lastTargetX: number;
  lastTargetY: number;
  lastTargetVx: number;
  lastTargetVy: number;
  closestDistM: number;
  inTerminal: boolean;
  gLoad: number;
  mach: number;
  rangeToTargetM: number;
  timeToInterceptS: number;
  predictedX: number;
  predictedY: number;
  thrustFraction: number; // 0..1 for plume rendering
  selfDestructReason?: string;
}

export interface ShotRecord {
  interceptorId: InterceptorId;
  threatId: string;
  threatType: ThreatType;
  result: 'hit' | 'damage' | 'miss';
  reason: string;
  cost: number;
  missDistanceM: number;
  launchTimeS: number;
  endTimeS: number;
}

export interface PredictionResult {
  interceptorId: InterceptorId;
  batteryId: string | null;
  status: ShotStatus;
  canLaunch: boolean;
  killChance: number; // 0..1
  timeToInterceptS: number;
  interceptPoint: Vec2 | null;
  rangeKm: number;
  stock: number;
  reloadLeftS: number;
  channelsFree: number;
  channelsTotal: number;
  trajectory: Vec2[]; // sampled predicted path for overlay
}

export type SimEvent =
  | { type: 'launch'; interceptorId: string; specId: InterceptorId; batteryId: string; x: number; y: number; heading: number; launchStyle: 'cold' | 'hot' }
  | { type: 'boosterSep'; interceptorId: string; x: number; y: number; vx: number; vy: number; heading: number }
  | { type: 'motorIgnite'; interceptorId: string; x: number; y: number; heading: number }
  | { type: 'detonate'; entityId: string; x: number; y: number; radiusM: number; altM: number; hitKind: 'kill' | 'damage' | 'miss' | 'selfDestruct' | 'impact'; targetId?: string; targetCategory?: string; targetSpriteKey?: string; targetHeading?: number; targetRoll?: number; targetVx?: number; targetVy?: number; targetLengthM?: number; hitOffset?: Vec2 }
  | { type: 'trackNew'; threatId: string; trackId: number; x: number; y: number }
  | { type: 'trackState'; threatId: string; state: TrackState }
  | { type: 'trackLost'; threatId: string; x: number; y: number }
  | { type: 'siteHit'; siteId: string; x: number; y: number; damage: number; destroyed: boolean }
  | { type: 'countermeasure'; x: number; y: number; vx: number; vy: number }
  | { type: 'weaponRelease'; threatId: string; x: number; y: number; vx: number; vy: number; kind: 'bomb' | 'decoy' | 'arm' }
  | { type: 'levelEnd'; victory: boolean; score: number };

export interface ScoreBreakdown {
  kills: number;
  damaged: number;
  leaks: number;
  shotsFired: number;
  shotsHit: number;
  shotsMissed: number;
  interceptorCost: number;
  killPoints: number;
  savedAssetPoints: number;
  leakPenalty: number;
  totalScore: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
}

export interface ScheduledSpawn {
  timeS: number;
  type: ThreatType;
  entryAltM: number;
  entryXM: number;
  targetSiteId: string;
  withDecoys: boolean;
  spawned: boolean;
}
