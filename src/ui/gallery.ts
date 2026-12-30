import { getAllSprites, type SpriteObjectEntry } from '../data/sprites';

/**
 * Built-in `?gallery` page showing every discovered asset from `src/data/sprites.json`,
 * its `parts` bounding boxes, nozzle / rotor hub markers, and an interactive breakup preview.
 */
export function renderGalleryPage(root: HTMLElement): void {
  const sprites = getAllSprites();
  document.body.classList.add('gallery-body');

  root.innerHTML = `
    <div class="gallery-wrap">
      <header class="gallery-head">
        <div>
          <h1>ASSET GALLERY &amp; BREAKUP INSPECTOR</h1>
          <p>${sprites.length} discovered object(s) in <code>src/data/sprites.json</code> · Dynamic folder loader</p>
        </div>
        <div class="gallery-actions">
          <button id="gal-toggle-boxes" class="btn-pill active">Part Boxes</button>
          <button id="gal-breakup-all" class="btn-pill">Test Breakup</button>
          <a href="./" class="btn-pill primary">← Back to Theatre</a>
        </div>
      </header>
      <div class="gallery-grid" id="gal-grid"></div>
    </div>
  `;

  const grid = root.querySelector('#gal-grid') as HTMLElement;
  let showBoxes = true;
  let exploded = false;

  const cards: Array<{ entry: SpriteObjectEntry; canvas: HTMLCanvasElement; img: HTMLImageElement | null }> = [];

  for (const entry of sprites) {
    const card = document.createElement('div');
    card.className = 'gal-card';
    card.innerHTML = `
      <div class="gal-canvas-wrap">
        <canvas width="480" height="270"></canvas>
      </div>
      <div class="gal-meta">
        <div class="gal-title">
          <span class="gal-cat">${entry.category.toUpperCase()}</span>
          <strong>${entry.name}</strong>
        </div>
        <div class="gal-sub">
          ${entry.config?.length_m ? `length_m: <b>${entry.config.length_m}m</b>` : 'length_m: default'}
          · ${entry.parts.length} file(s)
          ${entry.config?.parts ? `· ${Object.keys(entry.config.parts).length} boxes` : '· auto-cut'}
        </div>
      </div>
    `;
    const canvas = card.querySelector('canvas')!;
    grid.appendChild(card);

    const record: { entry: SpriteObjectEntry; canvas: HTMLCanvasElement; img: HTMLImageElement | null } = {
      entry,
      canvas,
      img: null,
    };
    cards.push(record);

    const img = new Image();
    img.onload = () => {
      record.img = img;
      drawCard(record, showBoxes, exploded);
    };
    img.src = `./${entry.parts[0].file}`;
  }

  function redrawAll(): void {
    for (const c of cards) drawCard(c, showBoxes, exploded);
  }

  root.querySelector('#gal-toggle-boxes')!.addEventListener('click', (e) => {
    showBoxes = !showBoxes;
    (e.currentTarget as HTMLElement).classList.toggle('active', showBoxes);
    redrawAll();
  });

  root.querySelector('#gal-breakup-all')!.addEventListener('click', (e) => {
    exploded = !exploded;
    (e.currentTarget as HTMLElement).classList.toggle('active', exploded);
    (e.currentTarget as HTMLElement).textContent = exploded ? 'Reassemble' : 'Test Breakup';
    redrawAll();
  });
}

function drawCard(
  item: { entry: SpriteObjectEntry; canvas: HTMLCanvasElement; img: HTMLImageElement | null },
  showBoxes: boolean,
  exploded: boolean
): void {
  const { canvas, img, entry } = item;
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Checkerboard subtle backdrop
  ctx.fillStyle = '#0d1522';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.08)';
  for (let x = 0; x < w; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  if (!img) return;

  if (!exploded) {
    ctx.drawImage(img, 0, 0, w, h);
  } else {
    // Visual preview of jagged/box breakup pieces separated around center
    const boxes = entry.config?.parts
      ? Object.entries(entry.config.parts).filter(([k]) => !k.includes('hub') && !k.includes('nozzle'))
      : [];
    if (boxes.length >= 2) {
      boxes.forEach(([, b], idx) => {
        const sy = (b[0] / 1000) * img.naturalHeight;
        const sx = (b[1] / 1000) * img.naturalWidth;
        const sh = ((b[2] - b[0]) / 1000) * img.naturalHeight;
        const sw = ((b[3] - b[1]) / 1000) * img.naturalWidth;
        const dx = (b[1] / 1000) * w;
        const dy = (b[0] / 1000) * h;
        const dw = ((b[3] - b[1]) / 1000) * w;
        const dh = ((b[2] - b[0]) / 1000) * h;
        const cx = dx + dw * 0.5 - w * 0.5;
        const cy = dy + dh * 0.5 - h * 0.5;
        const mag = Math.max(1, Math.hypot(cx, cy));
        ctx.save();
        ctx.translate(dx + dw * 0.5 + (cx / mag) * 26, dy + dh * 0.5 + (cy / mag) * 18);
        ctx.rotate((idx % 2 === 0 ? 1 : -1) * 0.16);
        ctx.drawImage(img, sx, sy, sw, sh, -dw * 0.5, -dh * 0.5, dw, dh);
        ctx.restore();
      });
    } else {
      // Auto 5-slice strip preview
      for (let i = 0; i < 5; i++) {
        const f0 = i / 5;
        const sw = img.naturalWidth / 5;
        const dw = w / 5;
        ctx.save();
        const offX = (i - 2) * 16;
        const offY = (i % 2 === 0 ? -1 : 1) * 10;
        ctx.translate(f0 * w + dw * 0.5 + offX, h * 0.5 + offY);
        ctx.rotate((i - 2) * 0.08);
        ctx.drawImage(img, f0 * img.naturalWidth, 0, sw, img.naturalHeight, -dw * 0.5, -h * 0.5, dw, h);
        ctx.restore();
      }
    }
  }

  if (showBoxes && !exploded && entry.config?.parts) {
    const colors = ['#38bdf8', '#34d399', '#fbbf24', '#fb7185', '#c084fc', '#f97316'];
    Object.entries(entry.config.parts).forEach(([name, b], idx) => {
      const y0 = (b[0] / 1000) * h;
      const x0 = (b[1] / 1000) * w;
      const y1 = (b[2] / 1000) * h;
      const x1 = (b[3] / 1000) * w;
      const col = colors[idx % colors.length];
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.fillStyle = col;
      ctx.font = 'bold 10px monospace';
      ctx.fillText(name, x0 + 3, Math.max(11, y0 - 3));
    });
  }
}
