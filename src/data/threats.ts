import type { InterceptorId } from './interceptors';

export type ThreatType =
  | 'jet'
  | 'bomber'
  | 'helicopter'
  | 'drone'
  | 'cruise'
  | 'ballistic'
  | 'arm'
  | 'bomb'
  | 'decoy';

export interface ThreatSpec {
  type: ThreatType;
  label: string;
  shortLabel: string;
  category: string; // sprite folder category
  rcsM2: number;
  cruiseSpeedMS: number;
  maxSpeedMS: number;
  lengthM: number;
  massKg: number;
  dragCoeff: number;
  refAreaM2: number;
  maxG: number;
  hp: number;
  damageToSite: number;
  killScore: number;
  leakPenalty: number;
  counterHint: InterceptorId[];
  defaultAltMinM: number;
  defaultAltMaxM: number;
  color: string;
}

export const THREATS: Record<ThreatType, ThreatSpec> = {
  jet: {
    type: 'jet',
    label: 'Fighter Jet',
    shortLabel: 'FTR',
    category: 'jets',
    rcsM2: 3.2,
    cruiseSpeedMS: 330,
    maxSpeedMS: 540,
    lengthM: 15,
    massKg: 12_000,
    dragCoeff: 0.045,
    refAreaM2: 28,
    maxG: 7.5,
    hp: 100,
    damageToSite: 35,
    killScore: 450,
    leakPenalty: 350,
    counterHint: ['48n6', '9m96e2'],
    defaultAltMinM: 6_500,
    defaultAltMaxM: 13_500,
    color: '#fb7185',
  },
  bomber: {
    type: 'bomber',
    label: 'Heavy Bomber',
    shortLabel: 'BMB',
    category: 'bombers',
    rcsM2: 22.0,
    cruiseSpeedMS: 255,
    maxSpeedMS: 310,
    lengthM: 38,
    massKg: 85_000,
    dragCoeff: 0.042,
    refAreaM2: 120,
    maxG: 2.2,
    hp: 150,
    damageToSite: 70,
    killScore: 700,
    leakPenalty: 600,
    counterHint: ['48n6', '40n6'],
    defaultAltMinM: 10_500,
    defaultAltMaxM: 16_000,
    color: '#f97316',
  },
  helicopter: {
    type: 'helicopter',
    label: 'Attack Helicopter',
    shortLabel: 'HEL',
    category: 'helicopters',
    rcsM2: 1.4,
    cruiseSpeedMS: 88,
    maxSpeedMS: 102,
    lengthM: 17.5,
    massKg: 8_200,
    dragCoeff: 0.25,
    refAreaM2: 10,
    maxG: 2.5,
    hp: 80,
    damageToSite: 30,
    killScore: 380,
    leakPenalty: 300,
    counterHint: ['akash', '9m96e'],
    defaultAltMinM: 250,
    defaultAltMaxM: 1_200,
    color: '#fbbf24',
  },
  drone: {
    type: 'drone',
    label: 'Drone Swarm',
    shortLabel: 'UAV',
    category: 'drones',
    rcsM2: 0.14,
    cruiseSpeedMS: 68,
    maxSpeedMS: 82,
    lengthM: 3.4,
    massKg: 190,
    dragCoeff: 0.16,
    refAreaM2: 1.2,
    maxG: 2.8,
    hp: 35,
    damageToSite: 14,
    killScore: 140,
    leakPenalty: 160,
    counterHint: ['akash', '9m96e'],
    defaultAltMinM: 600,
    defaultAltMaxM: 3_500,
    color: '#a3e635',
  },
  cruise: {
    type: 'cruise',
    label: 'Cruise Missile',
    shortLabel: 'CM',
    category: 'missiles',
    rcsM2: 0.22,
    cruiseSpeedMS: 245,
    maxSpeedMS: 280,
    lengthM: 6.4,
    massKg: 1_450,
    dragCoeff: 0.12,
    refAreaM2: 0.45,
    maxG: 4.5,
    hp: 55,
    damageToSite: 48,
    killScore: 420,
    leakPenalty: 420,
    counterHint: ['9m96e2', 'akash_ng'],
    defaultAltMinM: 180,
    defaultAltMaxM: 650,
    color: '#f43f5e',
  },
  ballistic: {
    type: 'ballistic',
    label: 'Ballistic Missile',
    shortLabel: 'BM',
    category: 'missiles',
    rcsM2: 0.45,
    cruiseSpeedMS: 1_650,
    maxSpeedMS: 2_350,
    lengthM: 10.5,
    massKg: 4_800,
    dragCoeff: 0.2,
    refAreaM2: 0.72,
    maxG: 1.5,
    hp: 90,
    damageToSite: 85,
    killScore: 950,
    leakPenalty: 850,
    counterHint: ['pad', 'ashwin'],
    defaultAltMinM: 95_000,
    defaultAltMaxM: 128_000,
    color: '#e879f9',
  },
  arm: {
    type: 'arm',
    label: 'Anti-Radiation Missile',
    shortLabel: 'ARM',
    category: 'missiles',
    rcsM2: 0.28,
    cruiseSpeedMS: 680,
    maxSpeedMS: 920,
    lengthM: 4.2,
    massKg: 360,
    dragCoeff: 0.18,
    refAreaM2: 0.14,
    maxG: 12,
    hp: 40,
    damageToSite: 45,
    killScore: 520,
    leakPenalty: 420,
    counterHint: ['9m96e', 'akash_ng'],
    defaultAltMinM: 3_000,
    defaultAltMaxM: 11_000,
    color: '#38bdf8',
  },
  bomb: {
    type: 'bomb',
    label: 'Guided Bomb',
    shortLabel: 'BMB',
    category: 'missiles',
    rcsM2: 0.08,
    cruiseSpeedMS: 220,
    maxSpeedMS: 420,
    lengthM: 2.8,
    massKg: 450,
    dragCoeff: 0.22,
    refAreaM2: 0.18,
    maxG: 2.5,
    hp: 25,
    damageToSite: 28,
    killScore: 180,
    leakPenalty: 220,
    counterHint: ['akash', '9m96e'],
    defaultAltMinM: 1_000,
    defaultAltMaxM: 10_000,
    color: '#fdba74',
  },
  decoy: {
    type: 'decoy',
    label: 'RV Decoy',
    shortLabel: 'DCY',
    category: 'missiles',
    rcsM2: 0.38,
    cruiseSpeedMS: 1_650,
    maxSpeedMS: 2_250,
    lengthM: 3.2,
    massKg: 90,
    dragCoeff: 0.35,
    refAreaM2: 0.4,
    maxG: 0,
    hp: 15,
    damageToSite: 0,
    killScore: 20,
    leakPenalty: 0,
    counterHint: ['pad', 'ashwin'],
    defaultAltMinM: 80_000,
    defaultAltMaxM: 120_000,
    color: '#94a3b8',
  },
};
