import { Texture } from 'pixi.js';
import { getAllSprites, type NormBox, type SpriteObjectEntry } from '../data/sprites';
import { SeededRng } from '../sim/rng';

export interface BreakupPiece {
  name: string;
  texture: Texture;
  localOffsetX: number; // px relative to full canvas center (unscaled)
  localOffsetY: number;
  width: number;
  height: number;
  seedDirX: number;
  seedDirY: number;
}

export interface LoadedSpriteAsset {
  entry: SpriteObjectEntry;
  texture: Texture;
  canvasW: number;
  canvasH: number;
  visibleMinX: number;
  visibleMaxX: number;
  visibleMinY: number;
  visibleMaxY: number;
  visibleSpanX: number; // horizontal extent of non-transparent pixels
  lengthM: number;
  scaleToMeters: number; // multiply canvas px by this to get metres
  pivotXNorm: number; // 0..1 pivot inside canvas
  pivotYNorm: number;
  nozzleLocalNorm: { x: number; y: number }; // 0..1 normalized in canvas
  mainRotorHubNorm: { x: number; y: number } | null;
  tailRotorHubNorm: { x: number; y: number } | null;
  bakedRotors: boolean;
  partTextures: Map<string, Texture>;
  sourceCanvas: HTMLCanvasElement;
  breakupCache: BreakupPiece[] | null;
}

function boxCenterNorm(box: NormBox): { x: number; y: number } {
  return {
    x: (box[1] + box[3]) * 0.0005,
    y: (box[0] + box[2]) * 0.0005,
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

function measureAlphaBounds(canvas: HTMLCanvasElement): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { minX: 0, maxX: canvas.width, minY: 0, maxY: canvas.height };
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOffset + x * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX >= maxX || minY >= maxY) {
    return { minX: 0, maxX: width, minY: 0, maxY: height };
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Splits a single-image object canvas into 4–7 jagged pieces with darkened broken edges.
 * Uses `config.json` `parts` boxes if provided, otherwise seeded polygon cuts along the length.
 */
export function generateBreakupPieces(
  asset: LoadedSpriteAsset,
  seed = 1337
): BreakupPiece[] {
  if (asset.breakupCache) return asset.breakupCache;

  const w = asset.canvasW;
  const h = asset.canvasH;
  const srcCtx = asset.sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return [];
  const srcData = srcCtx.getImageData(0, 0, w, h).data;
  const rng = new SeededRng(seed);

  // Build list of shard regions (name + polygon test or box center distance)
  const parts = asset.entry.config?.parts;
  const breakupEntries: Array<{ name: string; cx: number; cy: number; box?: NormBox }> = [];

  if (parts && Object.keys(parts).length >= 2) {
    for (const [name, box] of Object.entries(parts)) {
      if (name.includes('hub') || name.includes('nozzle')) continue;
      if (!Array.isArray(box) || box.length !== 4) continue;
      breakupEntries.push({
        name,
        cx: ((box[1] + box[3]) * 0.5 * w) / 1000,
        cy: ((box[0] + box[2]) * 0.5 * h) / 1000,
        box,
      });
    }
  }

  // Fallback: automatic 5-piece seeded cuts mostly across the length
  if (breakupEntries.length < 3) {
    breakupEntries.length = 0;
    const count = 5;
    const spanX = asset.visibleMaxX - asset.visibleMinX;
    const midY = (asset.visibleMinY + asset.visibleMaxY) * 0.5;
    for (let i = 0; i < count; i++) {
      const f = (i + 0.5) / count;
      breakupEntries.push({
        name: `piece_${i + 1}`,
        cx: asset.visibleMinX + spanX * f + rng.range(-spanX * 0.04, spanX * 0.04),
        cy: midY + rng.range(-30, 30),
      });
    }
  }

  // Assign every visible pixel to nearest shard center with jagged Voronoi perturbation
  const pieceCount = breakupEntries.length;
  const assign = new Int16Array(w * h);
  assign.fill(-1);

  for (let y = asset.visibleMinY; y <= asset.visibleMaxY; y++) {
    const rowOff = y * w;
    for (let x = asset.visibleMinX; x <= asset.visibleMaxX; x++) {
      const idx = (rowOff + x) * 4;
      if (srcData[idx + 3] <= 24) continue;

      // Smooth deterministic jagged wave offset
      const jagX = Math.sin(y * 0.17 + x * 0.03) * 14 + Math.cos(y * 0.09) * 8;
      const jagY = Math.cos(x * 0.13) * 10;

      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pieceCount; i++) {
        const b = breakupEntries[i];
        const dx = (x + jagX - b.cx) * 0.85;
        const dy = (y + jagY - b.cy) * 1.1;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      assign[rowOff + x] = best;
    }
  }

  // Extract each piece onto a tightly cropped canvas & darken fracture edges
  const pieces: BreakupPiece[] = [];
  const cxAll = (asset.visibleMinX + asset.visibleMaxX) * 0.5;
  const cyAll = (asset.visibleMinY + asset.visibleMaxY) * 0.5;

  for (let i = 0; i < pieceCount; i++) {
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let pixels = 0;
    for (let y = asset.visibleMinY; y <= asset.visibleMaxY; y++) {
      const rowOff = y * w;
      for (let x = asset.visibleMinX; x <= asset.visibleMaxX; x++) {
        if (assign[rowOff + x] === i) {
          pixels++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (pixels < 18 || maxX <= minX || maxY <= minY) continue;

    const pw = maxX - minX + 1;
    const ph = maxY - minY + 1;
    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const ctx = c.getContext('2d')!;
    const outImg = ctx.createImageData(pw, ph);
    const outData = outImg.data;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (assign[y * w + x] !== i) continue;
        const sIdx = (y * w + x) * 4;
        const dIdx = ((y - minY) * pw + (x - minX)) * 4;
        // Detect if touching another shard -> darken broken fracture edge!
        const isSeam =
          (x > 0 && assign[y * w + (x - 1)] !== i && assign[y * w + (x - 1)] !== -1) ||
          (x < w - 1 && assign[y * w + (x + 1)] !== i && assign[y * w + (x + 1)] !== -1) ||
          (y > 0 && assign[(y - 1) * w + x] !== i && assign[(y - 1) * w + x] !== -1) ||
          (y < h - 1 && assign[(y + 1) * w + x] !== i && assign[(y + 1) * w + x] !== -1);

        const darken = isSeam ? 0.34 : 1.0;
        outData[dIdx] = Math.round(srcData[sIdx] * darken);
        outData[dIdx + 1] = Math.round(srcData[sIdx + 1] * darken);
        outData[dIdx + 2] = Math.round(srcData[sIdx + 2] * darken);
        outData[dIdx + 3] = srcData[sIdx + 3];
      }
    }
    ctx.putImageData(outImg, 0, 0);

    const pcx = (minX + maxX) * 0.5;
    const pcy = (minY + maxY) * 0.5;
    const dirX = pcx - cxAll;
    const dirY = pcy - cyAll;
    const dLen = Math.max(1, Math.hypot(dirX, dirY));

    pieces.push({
      name: breakupEntries[i].name,
      texture: Texture.from(c),
      localOffsetX: pcx - cxAll,
      localOffsetY: pcy - cyAll,
      width: pw,
      height: ph,
      seedDirX: dirX / dLen,
      seedDirY: dirY / dLen,
    });
  }

  asset.breakupCache = pieces;
  return pieces;
}

export class SpriteLibrary {
  private assets = new Map<string, LoadedSpriteAsset>();
  private byCategory = new Map<string, LoadedSpriteAsset[]>();
  private loaded = false;

  public async loadAll(): Promise<void> {
    if (this.loaded) return;
    const entries = getAllSprites();

    await Promise.all(
      entries.map(async (entry) => {
        try {
          const primaryPart = entry.parts[0];
          const img = await loadImage(`./${primaryPart.file}`);
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 512;
          canvas.height = img.naturalHeight || 288;
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const bounds = measureAlphaBounds(canvas);
          const spanX = Math.max(16, bounds.maxX - bounds.minX);
          const lengthM = entry.config?.length_m ?? (entry.category === 'jets' ? 15 : entry.category === 'helicopters' ? 17.5 : entry.category === 'launchers' ? 11 : 7);

          const parts = entry.config?.parts;
          const nozzleNorm = parts?.['engine nozzle']
            ? boxCenterNorm(parts['engine nozzle'])
            : { x: bounds.minX / canvas.width, y: ((bounds.minY + bounds.maxY) * 0.5) / canvas.height };

          const mainRotorHubNorm = parts?.['main rotor hub']
            ? boxCenterNorm(parts['main rotor hub'])
            : entry.category === 'helicopters'
              ? { x: 0.55, y: 0.32 }
              : null;

          const tailRotorHubNorm = parts?.['tail rotor hub']
            ? boxCenterNorm(parts['tail rotor hub'])
            : entry.category === 'helicopters'
              ? { x: 0.08, y: 0.35 }
              : null;

          const loadedAsset: LoadedSpriteAsset = {
            entry,
            texture: Texture.from(canvas),
            canvasW: canvas.width,
            canvasH: canvas.height,
            visibleMinX: bounds.minX,
            visibleMaxX: bounds.maxX,
            visibleMinY: bounds.minY,
            visibleMaxY: bounds.maxY,
            visibleSpanX: spanX,
            lengthM,
            scaleToMeters: lengthM / spanX,
            pivotXNorm: ((bounds.minX + bounds.maxX) * 0.5) / canvas.width,
            pivotYNorm: ((bounds.minY + bounds.maxY) * 0.5) / canvas.height,
            nozzleLocalNorm: nozzleNorm,
            mainRotorHubNorm,
            tailRotorHubNorm,
            bakedRotors: Boolean(entry.config?.baked_rotors),
            partTextures: new Map(),
            sourceCanvas: canvas,
            breakupCache: null,
          };

          this.assets.set(entry.id, loadedAsset);
          this.assets.set(entry.name, loadedAsset);
          const list = this.byCategory.get(entry.category) ?? [];
          list.push(loadedAsset);
          this.byCategory.set(entry.category, list);
        } catch (err) {
          console.warn(`Failed to load sprite ${entry.id}`, err);
        }
      })
    );

    this.loaded = true;
  }

  public get(category: string, preferredName?: string): LoadedSpriteAsset | null {
    if (preferredName) {
      const exact = this.assets.get(`${category}/${preferredName}`) ?? this.assets.get(preferredName);
      if (exact) return exact;
    }
    const list = this.byCategory.get(category);
    return list && list.length > 0 ? list[0] : null;
  }

  public getAll(): LoadedSpriteAsset[] {
    const out: LoadedSpriteAsset[] = [];
    for (const list of this.byCategory.values()) {
      for (const a of list) out.push(a);
    }
    return out;
  }
}
