import type { BatterySystemId, InterceptorId } from './interceptors';

export interface SiteBlueprint {
  id: string;
  name: string;
  kind: 'city' | 'command' | 'airbase' | 'radar' | 'battery';
  xM: number;
  mastHeightM?: number;
  maxHp: number;
  valueScore: number;
  radarRangeM?: number; // against 1 m² RCS target
  radarKind?: 'surveillance' | 'fire_control' | 'low_level';
  batterySystem?: BatterySystemId;
  interceptors?: InterceptorId[];
  fireChannels?: number;
  spriteKey?: string;
}

export const THEATRE_SITES: SiteBlueprint[] = [
  {
    id: 'city_alpha',
    name: 'Westport City',
    kind: 'city',
    xM: 28_000,
    maxHp: 200,
    valueScore: 2500,
  },
  {
    id: 'cmd_hq',
    name: 'Command Post',
    kind: 'command',
    xM: 58_000,
    maxHp: 120,
    valueScore: 1800,
  },
  {
    id: 'pad_bat',
    name: 'PAD Battery',
    kind: 'battery',
    xM: 74_000,
    maxHp: 100,
    valueScore: 900,
    batterySystem: 'pad',
    interceptors: ['pad'],
    fireChannels: 2,
    radarRangeM: 380_000,
    radarKind: 'fire_control',
    mastHeightM: 28,
    spriteKey: 's400',
  },
  {
    id: 'airbase_1',
    name: 'Falcon Airbase',
    kind: 'airbase',
    xM: 94_000,
    maxHp: 150,
    valueScore: 1500,
  },
  {
    id: 'ew_radar',
    name: 'OTH Surveillance',
    kind: 'radar',
    xM: 112_000,
    maxHp: 80,
    valueScore: 1200,
    mastHeightM: 65,
    radarRangeM: 490_000,
    radarKind: 'surveillance',
  },
  {
    id: 'aad_bat',
    name: 'AAD Ashwin',
    kind: 'battery',
    xM: 128_000,
    maxHp: 100,
    valueScore: 800,
    batterySystem: 'aad',
    interceptors: ['ashwin'],
    fireChannels: 3,
    radarRangeM: 240_000,
    radarKind: 'fire_control',
    mastHeightM: 24,
    spriteKey: 'akash',
  },
  {
    id: 's400_bat',
    name: 'S-400 Triumf',
    kind: 'battery',
    xM: 148_000,
    maxHp: 110,
    valueScore: 1200,
    batterySystem: 's400',
    interceptors: ['40n6', '48n6', '9m96e2', '9m96e'],
    fireChannels: 6,
    radarRangeM: 360_000,
    radarKind: 'fire_control',
    mastHeightM: 40,
    spriteKey: 's400',
  },
  {
    id: 'akash_bat',
    name: 'Akash Battery',
    kind: 'battery',
    xM: 170_000,
    maxHp: 100,
    valueScore: 700,
    batterySystem: 'akash',
    interceptors: ['akash', 'akash_ng'],
    fireChannels: 4,
    radarRangeM: 135_000,
    radarKind: 'fire_control',
    mastHeightM: 22,
    spriteKey: 'akash',
  },
  {
    id: 'gap_filler',
    name: 'Ridge Mast Radar',
    kind: 'radar',
    xM: 196_000,
    maxHp: 70,
    valueScore: 950,
    mastHeightM: 110,
    radarRangeM: 220_000,
    radarKind: 'low_level',
  },
];
