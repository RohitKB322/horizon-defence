import type { ThreatType } from './threats';

export interface WaveEntry {
  timeS: number;
  type: ThreatType;
  count: number;
  spacingS: number;
  entryAltM: number;
  entryXM?: number;
  targetSiteId?: string;
  withDecoys?: boolean;
}

export interface LevelSpec {
  id: number;
  name: string;
  subtitle: string;
  briefing: string;
  difficulty: 'normal' | 'hard';
  nightModeDefault?: boolean;
  waves: WaveEntry[];
  isEndless?: boolean;
  seedOffset: number;
}

export const LEVELS: LevelSpec[] = [
  {
    id: 1,
    name: 'First Watch',
    subtitle: 'Fighter Strike Tutorial',
    briefing: 'Strike jets ingressing from the east. Select a track, pick 48N6 or 9M96E2, and engage before weapons release.',
    difficulty: 'normal',
    seedOffset: 101,
    waves: [
      { timeS: 2, type: 'jet', count: 1, spacingS: 0, entryAltM: 9_500, entryXM: 470_000, targetSiteId: 'airbase_1' },
      { timeS: 22, type: 'jet', count: 2, spacingS: 7, entryAltM: 11_000, entryXM: 510_000, targetSiteId: 'city_alpha' },
      { timeS: 56, type: 'jet', count: 2, spacingS: 5, entryAltM: 7_500, entryXM: 530_000, targetSiteId: 's400_bat' },
    ],
  },
  {
    id: 2,
    name: 'Ridge Shadow',
    subtitle: 'Helicopters & Drones',
    briefing: 'Low-flying attack helicopters mask behind the central ridge. Watch the Ridge Mast radar and conserve costly S-400 shots.',
    difficulty: 'normal',
    seedOffset: 202,
    waves: [
      { timeS: 2, type: 'helicopter', count: 2, spacingS: 6, entryAltM: 500, entryXM: 350_000, targetSiteId: 'gap_filler' },
      { timeS: 20, type: 'drone', count: 4, spacingS: 4, entryAltM: 1_800, entryXM: 380_000, targetSiteId: 'akash_bat' },
      { timeS: 48, type: 'helicopter', count: 2, spacingS: 8, entryAltM: 420, entryXM: 360_000, targetSiteId: 's400_bat' },
      { timeS: 68, type: 'jet', count: 1, spacingS: 0, entryAltM: 9_000, entryXM: 490_000, targetSiteId: 'cmd_hq' },
    ],
  },
  {
    id: 3,
    name: 'Wave Skimmers',
    subtitle: 'Terrain-Hugging Cruise Missiles',
    briefing: 'Low-RCS cruise missiles follow terrain contours. Pair 9M96E2 and Akash-NG with bomber standoff screening.',
    difficulty: 'normal',
    seedOffset: 303,
    waves: [
      { timeS: 2, type: 'cruise', count: 2, spacingS: 5, entryAltM: 450, entryXM: 430_000, targetSiteId: 'city_alpha' },
      { timeS: 24, type: 'bomber', count: 1, spacingS: 0, entryAltM: 13_000, entryXM: 530_000, targetSiteId: 'airbase_1' },
      { timeS: 38, type: 'cruise', count: 3, spacingS: 4, entryAltM: 380, entryXM: 445_000, targetSiteId: 'cmd_hq' },
      { timeS: 68, type: 'arm', count: 2, spacingS: 6, entryAltM: 7_500, entryXM: 430_000, targetSiteId: 'ew_radar' },
    ],
  },
  {
    id: 4,
    name: 'High Horizon',
    subtitle: 'Two-Layer Ballistic Defence',
    briefing: 'Theatre ballistic missiles arc past 100 km. Engage high with PAD in space, then finish leakers with Ashwin.',
    difficulty: 'normal',
    nightModeDefault: true,
    seedOffset: 404,
    waves: [
      { timeS: 2, type: 'ballistic', count: 1, spacingS: 0, entryAltM: 112_000, entryXM: 560_000, targetSiteId: 'city_alpha' },
      { timeS: 36, type: 'ballistic', count: 2, spacingS: 10, entryAltM: 118_000, entryXM: 575_000, targetSiteId: 'cmd_hq', withDecoys: true },
      { timeS: 72, type: 'jet', count: 2, spacingS: 6, entryAltM: 10_000, entryXM: 515_000, targetSiteId: 'pad_bat' },
      { timeS: 92, type: 'ballistic', count: 1, spacingS: 0, entryAltM: 122_000, entryXM: 580_000, targetSiteId: 'airbase_1', withDecoys: true },
    ],
  },
  {
    id: 5,
    name: 'Saturation Storm',
    subtitle: 'Integrated Air & Missile Raid',
    briefing: 'Coordinated strike package across every altitude band. Manage channels, radar emissions, and interceptor stock.',
    difficulty: 'normal',
    seedOffset: 505,
    waves: [
      { timeS: 2, type: 'ballistic', count: 1, spacingS: 0, entryAltM: 116_000, entryXM: 575_000, targetSiteId: 'city_alpha', withDecoys: true },
      { timeS: 12, type: 'cruise', count: 3, spacingS: 4, entryAltM: 420, entryXM: 460_000, targetSiteId: 's400_bat' },
      { timeS: 24, type: 'jet', count: 3, spacingS: 5, entryAltM: 10_500, entryXM: 525_000, targetSiteId: 'airbase_1' },
      { timeS: 38, type: 'arm', count: 2, spacingS: 5, entryAltM: 8_000, entryXM: 440_000, targetSiteId: 'ew_radar' },
      { timeS: 52, type: 'helicopter', count: 2, spacingS: 6, entryAltM: 420, entryXM: 350_000, targetSiteId: 'gap_filler' },
      { timeS: 62, type: 'drone', count: 5, spacingS: 3.5, entryAltM: 2_100, entryXM: 390_000, targetSiteId: 'akash_bat' },
      { timeS: 78, type: 'ballistic', count: 2, spacingS: 9, entryAltM: 120_000, entryXM: 580_000, targetSiteId: 'cmd_hq', withDecoys: true },
    ],
  },
  {
    id: 6,
    name: 'Endless Watch',
    subtitle: 'Escalating Procedural Waves',
    briefing: 'Hold the horizon as escalating waves test your radar discipline and magazine depth.',
    difficulty: 'normal',
    isEndless: true,
    seedOffset: 909,
    waves: [
      { timeS: 2, type: 'jet', count: 2, spacingS: 6, entryAltM: 10_000, entryXM: 500_000, targetSiteId: 'airbase_1' },
      { timeS: 26, type: 'cruise', count: 2, spacingS: 5, entryAltM: 400, entryXM: 430_000, targetSiteId: 'city_alpha' },
    ],
  },
];
