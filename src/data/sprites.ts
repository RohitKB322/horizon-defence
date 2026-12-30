import rawManifest from './sprites.json';

export type SpriteCategory =
  | 'jets'
  | 'bombers'
  | 'helicopters'
  | 'drones'
  | 'missiles'
  | 'interceptors'
  | 'launchers'
  | 'radars';

export interface SpritePartEntry {
  order: number;
  name: string;
  file: string;
}

export type NormBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface SpriteConfig {
  length_m?: number;
  rcs_m2?: number;
  speed_ms?: number;
  subtype?: string;
  baked_rotors?: boolean;
  parts?: Record<string, NormBox>;
}

export interface SpriteObjectEntry {
  id: string;
  name: string;
  category: SpriteCategory;
  parts: SpritePartEntry[];
  config: SpriteConfig | null;
}

export type SpriteManifest = Record<SpriteCategory, SpriteObjectEntry[]>;

export const SPRITE_MANIFEST = rawManifest as unknown as SpriteManifest;

export function findSpriteByCategory(category: string, preferredKey?: string): SpriteObjectEntry | null {
  const list = SPRITE_MANIFEST[category as SpriteCategory];
  if (!list || list.length === 0) return null;
  if (preferredKey) {
    const exact = list.find((item) => item.name === preferredKey || item.config?.subtype === preferredKey);
    if (exact) return exact;
  }
  return list[0];
}

export function getAllSprites(): SpriteObjectEntry[] {
  return Object.values(SPRITE_MANIFEST).flat();
}
