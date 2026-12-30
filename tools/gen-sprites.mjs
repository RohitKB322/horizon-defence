import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const assetsRoot = path.join(root, 'public', 'assets');
const outFile = path.join(root, 'src', 'data', 'sprites.json');

const CATEGORIES = [
  'jets',
  'bombers',
  'helicopters',
  'drones',
  'missiles',
  'interceptors',
  'launchers',
  'radars',
];

const PART_RE = /^(\d+)_(.+)\.(png|webp|jpg|jpeg)$/i;

function scan() {
  const manifest = {};
  for (const cat of CATEGORIES) {
    const catDir = path.join(assetsRoot, cat);
    if (!fs.existsSync(catDir)) {
      fs.mkdirSync(catDir, { recursive: true });
    }
    const gitkeep = path.join(catDir, '.gitkeep');
    if (!fs.existsSync(gitkeep)) {
      fs.writeFileSync(gitkeep, '');
    }

    const entries = fs.readdirSync(catDir, { withFileTypes: true });
    const objects = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const objName = entry.name;
      const objDir = path.join(catDir, objName);
      const files = fs.readdirSync(objDir);
      const parts = [];
      for (const file of files) {
        const m = PART_RE.exec(file);
        if (!m) continue;
        parts.push({
          order: Number(m[1]),
          name: m[2],
          file: `assets/${cat}/${objName}/${file}`,
        });
      }
      parts.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
      if (parts.length === 0) continue;

      let config = null;
      const cfgPath = path.join(objDir, 'config.json');
      if (fs.existsSync(cfgPath)) {
        try {
          config = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
        } catch (err) {
          console.warn(`WARN invalid config.json for ${cat}/${objName}: ${err.message}`);
        }
      }

      objects.push({
        id: `${cat}/${objName}`,
        name: objName,
        category: cat,
        parts,
        config,
      });
    }

    objects.sort((a, b) => a.name.localeCompare(b.name));
    manifest[cat] = objects;
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  const total = Object.values(manifest).reduce((s, arr) => s + arr.length, 0);
  console.log(`sprites.json updated: ${total} object(s) across ${CATEGORIES.length} categories.`);
}

scan();
