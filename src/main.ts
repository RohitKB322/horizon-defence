import './styles.css';
import { AudioEngine } from './audio/audio';
import { AUTO_SLOMO_WINDOW_S, DEFAULT_TIME_SPEED, SIM_CFG, TIME_SPEEDS, WORLD, type QualityLevel } from './data/constants';
import { INTERCEPTOR_ORDER, INTERCEPTORS, type InterceptorId } from './data/interceptors';
import { LEVELS } from './data/levels';
import { THREATS } from './data/threats';
import { GameRenderer } from './render/renderer';
import { speedToMach } from './sim/atmosphere';
import { SimLoop } from './sim/loop';
import type { PredictionResult, SimEvent } from './sim/types';
import { SimWorld } from './sim/world';
import { renderGalleryPage } from './ui/gallery';
import { MinimapWidget } from './ui/minimap';
import { RadarScopeWidget } from './ui/radarScope';
import { loadSettings, saveSettings } from './ui/storage';

const appRoot = document.getElementById('app')!;

// Built-in asset & breakup inspector page (?gallery)
if (new URLSearchParams(window.location.search).has('gallery')) {
  renderGalleryPage(appRoot);
} else {
  void bootGame();
}

async function bootGame(): Promise<void> {
  const settings = loadSettings();
  const audio = new AudioEngine();
  audio.setEnabled(settings.audioEnabled);

  let currentLevelId = 1;
  let currentSeed: number = SIM_CFG.DEFAULT_SEED;
  let world = new SimWorld(currentLevelId, currentSeed);
  let loop = new SimLoop(world);
  loop.speedMultiplier = DEFAULT_TIME_SPEED;
  loop.paused = false;

  // Build shell DOM
  appRoot.innerHTML = `
    <div id="canvas-host"></div>

    <div class="hud-layer" id="hud">
      <!-- Top Bar -->
      <div class="top-bar">
        <div class="brand-pill glass">
          <div class="brand-dot"></div>
          <div>
            <div class="brand-title">Over the Horizon Defence</div>
            <div class="brand-sub" id="lvl-sub">Sector Ready</div>
          </div>
        </div>

        <div class="top-group glass">
          <div class="stat-chip"><span>Score</span><b id="hud-score">0</b></div>
          <div class="stat-chip hide-compact"><span>Kills</span><b id="hud-kills">0</b></div>
          <div class="stat-chip hide-compact"><span>Time</span><b id="hud-time">00:00</b></div>

          <div class="speed-group" id="speed-group">
            ${TIME_SPEEDS.map(
              (sp) =>
                `<button class="speed-btn ${sp === DEFAULT_TIME_SPEED ? 'active' : ''}" data-speed="${sp}">${sp === 0 ? '⏸' : sp + 'x'}</button>`
            ).join('')}
          </div>

          <button class="btn-pill ${settings.showRadarOverlay ? 'active' : ''}" id="btn-radar-cov" title="Toggle radar coverage overlay">COV</button>
          <button class="btn-pill ${settings.nightMode ? 'active' : ''}" id="btn-night" title="Toggle night mode">☽</button>
          <button class="btn-pill ${settings.audioEnabled ? 'active' : ''}" id="btn-audio" title="Toggle audio">🔊</button>
          <button class="btn-pill" id="btn-settings" title="Settings">⚙</button>
          <button class="btn-pill" id="btn-menu" title="Missions / Menu">☰</button>
        </div>
      </div>

      <!-- Left Drawer toggle (when collapsed) -->
      <button class="btn-pill glass drawer-toggle-tab" id="btn-open-drawer">RADAR &amp; TRACKS</button>

      <!-- Left Collapsible C2 Drawer -->
      <aside class="left-drawer glass" id="left-drawer">
        <div class="scope-wrap">
          <canvas class="scope-canvas" id="radar-scope" width="192" height="192"></canvas>
          <div class="scope-meta">
            <h4>Air Picture</h4>
            <div style="font-size:11px;font-variant-numeric:tabular-nums"><b id="track-count">0</b> active</div>
            <button class="btn-pill ${true ? 'active' : ''}" id="btn-radar-master" style="padding:4px 7px;font-size:10px;min-height:26px">RADAR ON</button>
            <button class="btn-pill" id="btn-close-drawer" style="padding:4px 7px;font-size:10px;min-height:26px">HIDE ◀</button>
          </div>
        </div>
        <div class="track-list" id="track-list"></div>
      </aside>

      <!-- Right Altitude Ruler -->
      <div class="alt-ruler glass" id="alt-ruler">
        <div class="ruler-grad"></div>
        <div class="ruler-label" style="top:1%">SPACE</div>
        <div class="ruler-tick" style="top:${((1 - 85 / 150) * 100).toFixed(1)}%">85k</div>
        <div class="ruler-label" style="top:${((1 - 82 / 150) * 100).toFixed(1)}%">MESO</div>
        <div class="ruler-tick" style="top:${((1 - 50 / 150) * 100).toFixed(1)}%">50k</div>
        <div class="ruler-label" style="top:${((1 - 46 / 150) * 100).toFixed(1)}%">STRAT</div>
        <div class="ruler-tick" style="top:${((1 - 12 / 150) * 100).toFixed(1)}%">12k</div>
        <div class="ruler-label" style="top:93%">TROP</div>
        <div id="ruler-markers"></div>
      </div>

      <!-- Bottom-left Minimap -->
      <div class="minimap-card glass">
        <div class="minimap-label">600 KM × 150 KM</div>
        <canvas class="minimap-canvas" id="minimap" width="428" height="132"></canvas>
      </div>

      <!-- Camera quick pills -->
      <div class="cam-bar glass" id="cam-bar">
        <button class="btn-pill" data-cam="overview">OVERVIEW</button>
        <button class="btn-pill" data-cam="base">BASE</button>
        <button class="btn-pill" data-cam="next-msl">NEXT MSL</button>
        <button class="btn-pill" data-cam="follow">FOLLOW</button>
        <button class="btn-pill" data-cam="cinematic">CINEMATIC</button>
      </div>

      <!-- Contextual Launch Panel (selected threat) -->
      <div class="launch-panel glass" id="launch-panel" style="display:none"></div>

      <!-- Live Missile Action Bar (selected interceptor) -->
      <div class="missile-bar glass" id="missile-bar" style="display:none"></div>

      <!-- Toast -->
      <div class="toast" id="toast" style="opacity:0"></div>
    </div>

    <!-- Menu / Mission select modal -->
    <div class="modal-backdrop" id="menu-modal"></div>

    <!-- Settings modal -->
    <div class="modal-backdrop" id="settings-modal" style="display:none"></div>

    <!-- Debrief modal -->
    <div class="modal-backdrop" id="debrief-modal" style="display:none"></div>
  `;

  const host = document.getElementById('canvas-host')!;
  const renderer = await GameRenderer.create(host, currentSeed, settings.quality);
  renderer.setNightMode(settings.nightMode);
  renderer.setRadarCoverageVisible(settings.showRadarOverlay);
  renderer.bindWorld(world);

  const minimap = new MinimapWidget(document.getElementById('minimap') as HTMLCanvasElement, (wx, wy) => {
    renderer.camera.focusWorldPoint(wx, wy);
  });
  const radarScope = new RadarScopeWidget(document.getElementById('radar-scope') as HTMLCanvasElement);

  // Selection & UI state
  let inMenu = true;
  let selectedThreatId: string | null = null;
  let selectedInterceptorId: string | null = null;
  let chosenSpecId: InterceptorId = '48n6';
  let salvoCount: 1 | 2 = 1;
  let cachedPredictions: PredictionResult[] = [];
  let lastPredUpdate = 0;
  let toastTimer = 0;
  let drawerOpen = window.innerWidth > 760;

  const leftDrawer = document.getElementById('left-drawer')!;
  const launchPanel = document.getElementById('launch-panel')!;
  const missileBar = document.getElementById('missile-bar')!;
  const menuModal = document.getElementById('menu-modal')!;
  const settingsModal = document.getElementById('settings-modal')!;
  const debriefModal = document.getElementById('debrief-modal')!;
  const toastEl = document.getElementById('toast')!;

  function syncDrawer(): void {
    leftDrawer.classList.toggle('collapsed', !drawerOpen);
  }
  syncDrawer();

  function showToast(msg: string): void {
    toastEl.textContent = msg;
    toastEl.style.opacity = '1';
    toastTimer = 2.4;
  }

  function startLevel(levelId: number, seed?: number): void {
    audio.unlock();
    currentLevelId = levelId;
    currentSeed = seed !== undefined ? seed >>> 0 : (SIM_CFG.DEFAULT_SEED + levelId * 97 + Math.floor(Math.random() * 1000)) >>> 0;
    world = new SimWorld(currentLevelId, currentSeed);
    loop = new SimLoop(world);
    loop.paused = false;
    loop.speedMultiplier = DEFAULT_TIME_SPEED;
    selectedThreatId = null;
    selectedInterceptorId = null;
    cachedPredictions = [];
    inMenu = false;

    if (world.level.nightModeDefault) {
      settings.nightMode = true;
      renderer.setNightMode(true);
      document.getElementById('btn-night')!.classList.add('active');
    }

    renderer.bindWorld(world);
    renderer.camera.setOverview();
    document.getElementById('lvl-sub')!.textContent = `L${world.level.id}: ${world.level.name}`;
    menuModal.style.display = 'none';
    debriefModal.style.display = 'none';
    syncSpeedButtons();
    showToast(`${world.level.name} — Watch radar for incoming tracks`);
  }

  function syncSpeedButtons(): void {
    document.querySelectorAll('#speed-group .speed-btn').forEach((btn) => {
      const sp = Number((btn as HTMLElement).dataset.speed);
      const isActive = loop.paused ? sp === 0 : sp === loop.speedMultiplier;
      btn.classList.toggle('active', isActive);
    });
  }

  function selectThreat(id: string | null): void {
    selectedThreatId = id;
    if (id) {
      selectedInterceptorId = null;
      refreshPredictions(true);
      // Auto-pick best available GOOD SHOT interceptor for instant 1-tap launch!
      const best =
        cachedPredictions.find((p) => p.status === 'GOOD SHOT' && p.canLaunch) ??
        cachedPredictions.find((p) => p.status === 'MARGINAL' && p.canLaunch);
      if (best) chosenSpecId = best.interceptorId;
      renderLaunchPanel();
    } else {
      cachedPredictions = [];
      launchPanel.style.display = 'none';
    }
  }

  function selectInterceptor(id: string | null): void {
    selectedInterceptorId = id;
    if (id) {
      selectedThreatId = null;
      cachedPredictions = [];
      launchPanel.style.display = 'none';
    }
    renderMissileBar();
  }

  function refreshPredictions(force = false): void {
    if (!selectedThreatId) {
      cachedPredictions = [];
      return;
    }
    const now = performance.now();
    if (!force && now - lastPredUpdate < 180) return;
    lastPredUpdate = now;
    const thr = world.threats.find((t) => t.id === selectedThreatId && t.alive);
    if (!thr || thr.track.state === 'UNDETECTED') {
      selectThreat(null);
      return;
    }
    cachedPredictions = world.getAllPredictions(selectedThreatId);
  }

  function fireSelected(): void {
    audio.unlock();
    if (!selectedThreatId) return;
    if (loop.paused && !settings.allowOrdersWhilePaused) {
      showToast('Orders disabled while paused');
      return;
    }
    const ok = world.launchInterceptor(chosenSpecId, selectedThreatId, salvoCount);
    if (ok) {
      showToast(`${INTERCEPTORS[chosenSpecId].name}${salvoCount === 2 ? ' ×2' : ''} AWAY`);
      // Grab the newly launched interceptor for quick Follow button
      const newest = world.interceptors[world.interceptors.length - 1];
      if (newest) {
        renderer.camera.focusWorldPoint(
          (world.getBatteryForInterceptor(chosenSpecId)?.x ?? 148_000) + 45_000,
          Math.max(12_000, newest.y + 8_000),
          Math.max(renderer.camera.zoom, 0.008)
        );
      }
      refreshPredictions(true);
      renderLaunchPanel();
    } else {
      showToast('Cannot launch: check stock, reload, or channel');
    }
  }

  function renderLaunchPanel(): void {
    if (!selectedThreatId || inMenu) {
      launchPanel.style.display = 'none';
      return;
    }
    const t = world.threats.find((x) => x.id === selectedThreatId && x.alive);
    if (!t) {
      launchPanel.style.display = 'none';
      return;
    }
    const spec = THREATS[t.type];
    const tr = t.track;
    const altKm = (tr.y / 1000).toFixed(1);
    const mach = speedToMach(Math.hypot(tr.vx, tr.vy), tr.y).toFixed(2);
    const tti = tr.timeToImpactS > 0 && tr.timeToImpactS < 999 ? `${Math.round(tr.timeToImpactS)}s` : '--';
    const label = tr.typeKnown ? spec.label : 'Unknown Track';
    const activePred = cachedPredictions.find((p) => p.interceptorId === chosenSpecId) ?? null;

    launchPanel.style.display = 'flex';
    launchPanel.innerHTML = `
      <div class="launch-head">
        <div class="launch-target-info">
          <span class="track-badge ${tr.state}">${tr.state}</span>
          <strong>TRK-${String(tr.id).padStart(2, '0')} · ${label}</strong>
          <span style="font-size:11px;color:#94a3b8">ALT ${altKm}km · M${mach} · TTI ${tti}</span>
        </div>
        <div style="display:flex;gap:5px">
          <button class="btn-pill" id="lp-follow" style="min-height:24px;padding:2px 8px;font-size:10px">FOLLOW</button>
          <button class="btn-pill" id="lp-close" style="min-height:24px;padding:2px 7px;font-size:10px">✕</button>
        </div>
      </div>

      <div class="launch-grid">
        ${INTERCEPTOR_ORDER.map((id) => {
          const ispec = INTERCEPTORS[id];
          const p = cachedPredictions.find((x) => x.interceptorId === id);
          const status = p?.status ?? 'NO TRACK';
          const cls = status === 'GOOD SHOT' ? 'GOOD' : status === 'MARGINAL' ? 'MARGINAL' : 'BAD';
          const sel = id === chosenSpecId;
          const reload = p && p.reloadLeftS > 0.1 ? `${p.reloadLeftS.toFixed(0)}s` : `x${p?.stock ?? 0}`;
          return `
            <button class="int-card ${sel ? 'selected' : ''} ${p && !p.canLaunch ? 'disabled' : ''}" data-spec="${id}">
              <div class="int-name">
                <span style="display:flex;align-items:center;gap:4px">
                  <i class="int-dot" style="background:${ispec.color}"></i>${ispec.name}
                </span>
                <span style="color:#64748b;font-size:9px">${ispec.hotkey}</span>
              </div>
              <div class="int-meta">
                <span>${reload}</span>
                <span>CH ${p ? `${p.channelsFree}/${p.channelsTotal}` : '-'}</span>
              </div>
              <div class="int-status ${cls}">${status}</div>
            </button>
          `;
        }).join('')}
      </div>

      <div class="launch-actions">
        <div class="pred-readout">
          ${
            activePred
              ? `<span>RNG <b>${activePred.rangeKm.toFixed(0)} km</b></span>
                 <span>TTI <b>${activePred.timeToInterceptS > 0 ? activePred.timeToInterceptS.toFixed(1) + 's' : '--'}</b></span>
                 <span>Pk <b>${activePred.killChance > 0 ? Math.round(activePred.killChance * 100) + '%' : '--'}</b></span>
                 <span class="hide-compact">Cost <b>${INTERCEPTORS[chosenSpecId].cost}</b></span>`
              : ''
          }
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <button class="btn-pill ${salvoCount === 1 ? 'active' : ''}" data-salvo="1" style="min-height:34px">1× SGL</button>
          <button class="btn-pill ${salvoCount === 2 ? 'active' : ''}" data-salvo="2" style="min-height:34px">2× SALVO</button>
          <button class="btn-launch" id="btn-fire" ${activePred && activePred.canLaunch ? '' : 'disabled'}>LAUNCH</button>
        </div>
      </div>
    `;

    launchPanel.querySelector('#lp-close')?.addEventListener('click', () => selectThreat(null));
    launchPanel.querySelector('#lp-follow')?.addEventListener('click', () => {
      renderer.camera.follow(t.id, 'threat', false);
    });
    launchPanel.querySelectorAll('.int-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        chosenSpecId = (btn as HTMLElement).dataset.spec as InterceptorId;
        renderLaunchPanel();
      });
    });
    launchPanel.querySelectorAll('[data-salvo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        salvoCount = Number((btn as HTMLElement).dataset.salvo) as 1 | 2;
        renderLaunchPanel();
      });
    });
    launchPanel.querySelector('#btn-fire')?.addEventListener('click', () => fireSelected());
  }

  function renderMissileBar(): void {
    if (!selectedInterceptorId || inMenu) {
      missileBar.style.display = 'none';
      return;
    }
    const m = world.interceptors.find((x) => x.id === selectedInterceptorId && x.alive);
    if (!m) {
      selectedInterceptorId = null;
      missileBar.style.display = 'none';
      return;
    }
    const spec = INTERCEPTORS[m.specId];
    missileBar.style.display = 'flex';
    missileBar.innerHTML = `
      <div>
        <strong style="color:${spec.color}">${spec.name}</strong>
        <span style="margin-left:6px;font-size:10px;color:#94a3b8;text-transform:uppercase">${m.phase}</span>
      </div>
      <div style="font-size:11px;color:#cbd5e1">
        ALT <b>${(m.y / 1000).toFixed(1)}km</b> ·
        M<b>${m.mach.toFixed(1)}</b> ·
        <b>${m.gLoad.toFixed(0)}G</b> ·
        RNG <b>${(m.rangeToTargetM / 1000).toFixed(1)}km</b>
      </div>
      <button class="btn-pill ${renderer.camera.mode === 'FOLLOW' ? 'active' : ''}" id="mb-follow">FOLLOW</button>
      <button class="btn-pill ${renderer.camera.mode === 'CINEMATIC' ? 'active' : ''}" id="mb-cine">CINE</button>
      <button class="btn-pill danger" id="mb-sd">DESTRUCT</button>
    `;
    missileBar.querySelector('#mb-follow')?.addEventListener('click', () => renderer.camera.follow(m.id, 'interceptor', false));
    missileBar.querySelector('#mb-cine')?.addEventListener('click', () => renderer.camera.follow(m.id, 'interceptor', true));
    missileBar.querySelector('#mb-sd')?.addEventListener('click', () => {
      world.selfDestructInterceptor(m.id);
      selectInterceptor(null);
    });
  }

  function renderTrackList(): void {
    const listEl = document.getElementById('track-list')!;
    const visible = world.threats
      .filter((t) => t.alive && t.track.state !== 'UNDETECTED')
      .sort((a, b) => a.track.timeToImpactS - b.track.timeToImpactS);

    document.getElementById('track-count')!.textContent = String(visible.length);
    if (visible.length === 0) {
      listEl.innerHTML = `<div class="empty-tracks">Airspace clear.<br/>Scanning horizon...</div>`;
      return;
    }

    listEl.innerHTML = visible
      .map((t) => {
        const tr = t.track;
        const sel = t.id === selectedThreatId;
        const name = tr.typeKnown ? THREATS[t.type].shortLabel : 'UNK';
        return `
          <button class="track-item ${sel ? 'selected' : ''}" data-tid="${t.id}">
            <div class="track-row">
              <strong>T-${String(tr.id).padStart(2, '0')} ${name}</strong>
              <span class="track-badge ${tr.state}">${tr.state === 'IDENTIFIED' ? 'ID' : tr.state === 'TRACKED' ? 'TRK' : tr.state}</span>
            </div>
            <div class="track-row" style="color:#94a3b8;font-size:10px">
              <span>${Math.round(tr.x / 1000)}km · ${(tr.y / 1000).toFixed(1)}km</span>
              <span>TTI ${Math.round(tr.timeToImpactS)}s</span>
            </div>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.track-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.tid!;
        selectThreat(id);
        const thr = world.threats.find((x) => x.id === id);
        if (thr) {
          renderer.camera.focusWorldPoint(thr.track.x, Math.max(8_000, thr.track.y), Math.max(renderer.camera.zoom, 0.0045));
        }
      });
    });
  }

  function renderAltitudeRuler(): void {
    const markers = document.getElementById('ruler-markers')!;
    let html = '';

    if (selectedThreatId) {
      const t = world.threats.find((x) => x.id === selectedThreatId && x.alive);
      if (t) {
        const topPct = Math.max(2, Math.min(98, (1 - t.track.y / WORLD.HEIGHT_M) * 100));
        const col = THREATS[t.type].color;
        html += `<div class="ruler-marker" style="top:${topPct}%;background:${col};color:${col}">
          <div class="ruler-marker-tag">T-${t.trackId} ${(t.track.y / 1000).toFixed(1)}km</div>
        </div>`;
      }
    }

    if (selectedInterceptorId) {
      const m = world.interceptors.find((x) => x.id === selectedInterceptorId && x.alive);
      if (m) {
        const topPct = Math.max(2, Math.min(98, (1 - m.y / WORLD.HEIGHT_M) * 100));
        const col = INTERCEPTORS[m.specId].color;
        html += `<div class="ruler-marker" style="top:${topPct}%;background:${col};color:${col}">
          <div class="ruler-marker-tag">M${m.mach.toFixed(1)} · ${(m.y / 1000).toFixed(1)}km</div>
        </div>`;
      }
    }

    markers.innerHTML = html;
  }

  function openMenu(): void {
    inMenu = true;
    launchPanel.style.display = 'none';
    missileBar.style.display = 'none';
    menuModal.style.display = 'flex';
    menuModal.innerHTML = `
      <div class="modal-card">
        <div class="hero-head">
          <div>
            <h1>Over the Horizon Defence</h1>
            <p>Real-time side-view integrated air &amp; missile defence command · Landscape mobile &amp; desktop</p>
          </div>
          <a href="?gallery" class="btn-pill">Asset Gallery</a>
        </div>
        <div class="level-grid">
          ${LEVELS.map((l) => {
            const best = settings.bestScores[l.id];
            return `
              <button class="level-card" data-lvl="${l.id}">
                <span class="lvl-num">${l.isEndless ? 'ENDLESS MODE' : `MISSION 0${l.id}`}</span>
                <strong>${l.name}</strong>
                <small>${l.subtitle}</small>
                ${best !== undefined ? `<small style="color:#4ade80">Best: ${best}</small>` : ''}
              </button>
            `;
          }).join('')}
        </div>
        <div class="modal-foot">
          <span style="font-size:11px;color:#94a3b8">
            Controls: Drag to pan · Pinch/Wheel zoom · Tap track → Launch · Keys: Tab / 1–8 / Space / F / P
          </span>
          <button class="btn-pill primary" id="btn-quick-start">Start Mission 1</button>
        </div>
      </div>
    `;
    menuModal.querySelectorAll('.level-card').forEach((card) => {
      card.addEventListener('click', () => startLevel(Number((card as HTMLElement).dataset.lvl)));
    });
    menuModal.querySelector('#btn-quick-start')?.addEventListener('click', () => startLevel(1));
  }

  function openSettings(): void {
    settingsModal.style.display = 'flex';
    settingsModal.innerHTML = `
      <div class="modal-card" style="width:min(440px,100%)">
        <div class="hero-head" style="margin-bottom:8px">
          <div><h1 style="font-size:18px">Settings</h1></div>
          <button class="btn-pill" id="st-close">✕</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
          <label style="display:flex;justify-content:space-between;align-items:center">
            <span>Particle Quality</span>
            <select id="st-qual" style="background:#0f172a;color:#fff;border:1px solid #334155;padding:6px 10px;border-radius:8px">
              <option value="low" ${settings.quality === 'low' ? 'selected' : ''}>Low (Battery Saver)</option>
              <option value="medium" ${settings.quality === 'medium' ? 'selected' : ''}>Medium (Balanced)</option>
              <option value="high" ${settings.quality === 'high' ? 'selected' : ''}>High (Ultra Particles)</option>
            </select>
          </label>
          <label style="display:flex;justify-content:space-between;align-items:center">
            <span>Auto Slow-Mo on Intercept</span>
            <input type="checkbox" id="st-slomo" ${settings.autoSlomo ? 'checked' : ''} />
          </label>
          <label style="display:flex;justify-content:space-between;align-items:center">
            <span>Allow Orders While Paused</span>
            <input type="checkbox" id="st-paused-orders" ${settings.allowOrdersWhilePaused ? 'checked' : ''} />
          </label>
        </div>
      </div>
    `;
    settingsModal.querySelector('#st-close')?.addEventListener('click', () => {
      settingsModal.style.display = 'none';
    });
    settingsModal.querySelector('#st-qual')?.addEventListener('change', (e) => {
      settings.quality = (e.target as HTMLSelectElement).value as QualityLevel;
      renderer.setQuality(settings.quality);
      saveSettings(settings);
    });
    settingsModal.querySelector('#st-slomo')?.addEventListener('change', (e) => {
      settings.autoSlomo = (e.target as HTMLInputElement).checked;
      saveSettings(settings);
    });
    settingsModal.querySelector('#st-paused-orders')?.addEventListener('change', (e) => {
      settings.allowOrdersWhilePaused = (e.target as HTMLInputElement).checked;
      saveSettings(settings);
    });
  }

  function openDebrief(): void {
    const sc = world.score ?? world.getCurrentScore();
    const prevBest = settings.bestScores[world.level.id] ?? 0;
    if (sc.totalScore > prevBest) {
      settings.bestScores[world.level.id] = sc.totalScore;
      saveSettings(settings);
    }
    debriefModal.style.display = 'flex';
    debriefModal.innerHTML = `
      <div class="modal-card">
        <div class="hero-head">
          <div>
            <h1>${world.victory ? 'Airspace Secured' : 'Defence Breached'}</h1>
            <p>Mission ${world.level.id}: ${world.level.name} · Seed <code>${world.seed}</code></p>
          </div>
          <div class="grade-badge">${sc.grade}</div>
        </div>
        <div class="debrief-stats">
          <div class="d-stat"><span>Total Score</span><strong>${sc.totalScore}</strong></div>
          <div class="d-stat"><span>Kills / Leaks</span><strong>${sc.kills + sc.damaged} / ${sc.leaks}</strong></div>
          <div class="d-stat"><span>Saved Assets</span><strong>${sc.savedAssetPoints}</strong></div>
          <div class="d-stat"><span>Ordnance Cost</span><strong>-${sc.interceptorCost}</strong></div>
        </div>
        <div class="shot-log">
          <table>
            <thead><tr><th>Missile</th><th>Target</th><th>Result</th><th>Miss (m)</th><th>Reason</th></tr></thead>
            <tbody>
              ${
                world.shots.length === 0
                  ? '<tr><td colspan="5" style="text-align:center;color:#94a3b8">No shots fired</td></tr>'
                  : world.shots
                      .map(
                        (s) => `<tr>
                        <td>${INTERCEPTORS[s.interceptorId].name}</td>
                        <td>${s.threatType.toUpperCase()}</td>
                        <td style="color:${s.result === 'hit' ? '#4ade80' : s.result === 'damage' ? '#fbbf24' : '#f87171'}">${s.result.toUpperCase()}</td>
                        <td>${Number.isFinite(s.missDistanceM) ? Math.round(s.missDistanceM) : '-'}</td>
                        <td>${s.reason}</td>
                      </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
        <div class="modal-foot">
          <button class="btn-pill" id="db-menu">Missions</button>
          <div style="display:flex;gap:8px">
            <button class="btn-pill" id="db-retry">Replay Seed</button>
            ${
              world.level.id < LEVELS.length
                ? `<button class="btn-pill primary" id="db-next">Next Mission →</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
    debriefModal.querySelector('#db-menu')?.addEventListener('click', () => {
      debriefModal.style.display = 'none';
      openMenu();
    });
    debriefModal.querySelector('#db-retry')?.addEventListener('click', () => startLevel(world.level.id, world.seed));
    debriefModal.querySelector('#db-next')?.addEventListener('click', () => startLevel(world.level.id + 1));
  }

  // Wire HUD buttons
  document.querySelectorAll('#speed-group .speed-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sp = Number((btn as HTMLElement).dataset.speed);
      if (sp === 0) {
        loop.paused = true;
      } else {
        loop.paused = false;
        loop.speedMultiplier = sp;
      }
      syncSpeedButtons();
    });
  });

  document.getElementById('btn-radar-cov')!.addEventListener('click', (e) => {
    settings.showRadarOverlay = !settings.showRadarOverlay;
    renderer.setRadarCoverageVisible(settings.showRadarOverlay);
    (e.currentTarget as HTMLElement).classList.toggle('active', settings.showRadarOverlay);
    saveSettings(settings);
  });

  document.getElementById('btn-night')!.addEventListener('click', (e) => {
    settings.nightMode = !settings.nightMode;
    renderer.setNightMode(settings.nightMode);
    (e.currentTarget as HTMLElement).classList.toggle('active', settings.nightMode);
    saveSettings(settings);
  });

  document.getElementById('btn-audio')!.addEventListener('click', (e) => {
    audio.unlock();
    settings.audioEnabled = !settings.audioEnabled;
    audio.setEnabled(settings.audioEnabled);
    (e.currentTarget as HTMLElement).classList.toggle('active', settings.audioEnabled);
    saveSettings(settings);
  });

  document.getElementById('btn-radar-master')!.addEventListener('click', (e) => {
    const anyOn = world.sites.some((s) => s.hasRadar && s.radarOn && !s.destroyed);
    world.setAllRadars(!anyOn);
    const btn = e.currentTarget as HTMLElement;
    btn.textContent = !anyOn ? 'RADAR ON' : 'RADAR OFF';
    btn.classList.toggle('active', !anyOn);
    btn.classList.toggle('warn', anyOn);
    showToast(!anyOn ? 'Radars emitting' : 'EMCON: All radars silent');
  });

  document.getElementById('btn-settings')!.addEventListener('click', openSettings);
  document.getElementById('btn-menu')!.addEventListener('click', openMenu);
  document.getElementById('btn-open-drawer')!.addEventListener('click', () => {
    drawerOpen = true;
    syncDrawer();
  });
  document.getElementById('btn-close-drawer')!.addEventListener('click', () => {
    drawerOpen = false;
    syncDrawer();
  });

  document.querySelectorAll('#cam-bar [data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = (btn as HTMLElement).dataset.cam;
      if (action === 'overview') renderer.camera.setOverview();
      else if (action === 'base') renderer.camera.focusBase();
      else if (action === 'next-msl') {
        const live = world.interceptors.filter((i) => i.alive);
        if (live.length === 0) {
          showToast('No live interceptors');
          return;
        }
        const curIdx = live.findIndex((i) => i.id === selectedInterceptorId);
        const next = live[(curIdx + 1) % live.length];
        selectInterceptor(next.id);
        renderer.camera.follow(next.id, 'interceptor', false);
      } else if (action === 'follow') {
        if (selectedInterceptorId) renderer.camera.follow(selectedInterceptorId, 'interceptor', false);
        else if (selectedThreatId) renderer.camera.follow(selectedThreatId, 'threat', false);
      } else if (action === 'cinematic') {
        if (selectedInterceptorId) renderer.camera.follow(selectedInterceptorId, 'interceptor', true);
        else {
          const first = world.interceptors.find((i) => i.alive);
          if (first) {
            selectInterceptor(first.id);
            renderer.camera.follow(first.id, 'interceptor', true);
          }
        }
      }
    });
  });

  // Pointer & multi-touch camera controls (pan, pinch zoom, tap selection)
  const canvas = renderer.app.canvas;
  const pointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist = 0;
  let downPos: { x: number; y: number; time: number } | null = null;
  let lastMoveTime = performance.now();

  canvas.addEventListener('pointerdown', (e) => {
    audio.unlock();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downPos = { x: e.clientX, y: e.clientY, time: performance.now() };
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      downPos = null;
    }
    lastMoveTime = performance.now();
  });

  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = performance.now();
    const dtS = Math.max(0.008, (now - lastMoveTime) / 1000);
    lastMoveTime = now;

    if (pointers.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.hypot(dx, dy) > 0.5) {
        renderer.camera.panByScreen(dx, dy, dtS);
      }
      prev.x = e.clientX;
      prev.y = e.clientY;
    } else if (pointers.size === 2) {
      prev.x = e.clientX;
      prev.y = e.clientY;
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (lastPinchDist > 10 && dist > 10) {
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        renderer.camera.zoomAtScreen(midX, midY, dist / lastPinchDist);
      }
      lastPinchDist = dist;
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (downPos && pointers.size === 1) {
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      const elapsed = performance.now() - downPos.time;
      if (moved < 10 && elapsed < 360 && !inMenu) {
        const picked = renderer.pickEntityAtScreen(e.clientX, e.clientY, world);
        if (picked?.kind === 'threat') selectThreat(picked.id);
        else if (picked?.kind === 'interceptor') selectInterceptor(picked.id);
        else {
          selectThreat(null);
          selectInterceptor(null);
        }
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinchDist = 0;
  });

  canvas.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    lastPinchDist = 0;
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      renderer.camera.zoomAtScreen(e.clientX, e.clientY, factor);
    },
    { passive: false }
  );

  // Desktop keyboard shortcuts (Section 10)
  window.addEventListener('keydown', (e) => {
    if (inMenu) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const list = world.threats.filter((t) => t.alive && t.track.state !== 'UNDETECTED');
      if (list.length === 0) return;
      const idx = list.findIndex((t) => t.id === selectedThreatId);
      const next = list[(idx + 1) % list.length];
      selectThreat(next.id);
    } else if (e.key >= '1' && e.key <= '8') {
      const id = INTERCEPTOR_ORDER[Number(e.key) - 1];
      if (id) {
        chosenSpecId = id;
        renderLaunchPanel();
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      fireSelected();
    } else if (e.key.toLowerCase() === 'f') {
      if (selectedInterceptorId) renderer.camera.follow(selectedInterceptorId, 'interceptor', false);
      else if (selectedThreatId) renderer.camera.follow(selectedThreatId, 'threat', false);
    } else if (e.key.toLowerCase() === 'p') {
      loop.paused = !loop.paused;
      syncSpeedButtons();
    }
  });

  window.addEventListener('resize', () => renderer.resize());

  // Main render loop
  let lastFrame = performance.now();
  let uiAccum = 0;

  // Show menu immediately over the live atmospheric world!
  openMenu();

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dtS = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;

    // Optional auto slow-mo for the final 2 seconds of a followed intercept!
    let autoSlomo = false;
    if (settings.autoSlomo && renderer.camera.mode !== 'FREE' && renderer.camera.followEntityKind === 'interceptor') {
      const m = world.interceptors.find((i) => i.id === renderer.camera.followEntityId && i.alive);
      if (m && m.timeToInterceptS > 0 && m.timeToInterceptS < AUTO_SLOMO_WINDOW_S && m.rangeToTargetM < 12_000) {
        autoSlomo = true;
      }
    }
    loop.autoSlomoActive = autoSlomo;

    const { alpha } = inMenu ? { alpha: 1 } : loop.advance(dtS);

    if (!inMenu) {
      renderer.consumeSimEvents(world, (ev: SimEvent) => {
        audio.handleEvent(ev, renderer.camera.x, renderer.camera.y);
        if (ev.type === 'trackNew') {
          showToast(`NEW CONTACT · TRK-${String(ev.trackId).padStart(2, '0')}`);
        } else if (ev.type === 'siteHit') {
          showToast(ev.destroyed ? `SITE DESTROYED!` : `SITE HIT! -${ev.damage} HP`);
        } else if (ev.type === 'levelEnd') {
          openDebrief();
        }
      });
    }

    const activePrediction = selectedThreatId
      ? cachedPredictions.find((p) => p.interceptorId === chosenSpecId) ?? null
      : null;

    renderer.render(
      dtS,
      world,
      alpha,
      {
        selectedThreatId,
        selectedInterceptorId,
        activePrediction,
        showDebugUndetected: false,
      },
      !inMenu && !loop.paused
    );

    if (toastTimer > 0) {
      toastTimer -= dtS;
      if (toastTimer <= 0) toastEl.style.opacity = '0';
    }

    // Throttle DOM HUD updates to ~6–8 Hz for ultra-smooth mobile frame pacing
    uiAccum += dtS;
    if (uiAccum >= 0.14) {
      uiAccum = 0;
      const sc = world.getCurrentScore();
      document.getElementById('hud-score')!.textContent = String(sc.totalScore);
      document.getElementById('hud-kills')!.textContent = String(sc.kills + sc.damaged);
      const mins = Math.floor(world.timeS / 60);
      const secs = Math.floor(world.timeS % 60);
      document.getElementById('hud-time')!.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

      minimap.render(world, renderer.camera, selectedThreatId);
      radarScope.render(world, 0.14, selectedThreatId);
      renderTrackList();
      renderAltitudeRuler();

      if (selectedThreatId && !inMenu) {
        refreshPredictions(false);
        renderLaunchPanel();
      }
      if (selectedInterceptorId && !inMenu) {
        renderMissileBar();
      }

      document.querySelectorAll('#cam-bar [data-cam]').forEach((btn) => {
        const mode = (btn as HTMLElement).dataset.cam;
        btn.classList.toggle(
          'active',
          (mode === 'follow' && renderer.camera.mode === 'FOLLOW') ||
            (mode === 'cinematic' && renderer.camera.mode === 'CINEMATIC')
        );
      });
    }
  }

  requestAnimationFrame(frame);
}
