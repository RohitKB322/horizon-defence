import { THEATRE_SITES } from '../data/batteries';
import { SIM_CFG, WORLD } from '../data/constants';
import { INTERCEPTOR_ORDER, INTERCEPTORS, type InterceptorId } from '../data/interceptors';
import { LEVELS, type LevelSpec } from '../data/levels';
import { THREATS, type ThreatType } from '../data/threats';
import { stepInterceptorFlight } from './flight';
import { closestApproachWithinStep } from './fuze';
import { updateRadarsAndTracks } from './radar';
import { SeededRng } from './rng';
import { computeScore } from './scoring';
import { generateTerrain, sampleTerrainHeight, type TerrainData } from './terrain';
import { stepThreat } from './threats';
import type {
  InterceptorEntity,
  PredictionResult,
  ScheduledSpawn,
  ScoreBreakdown,
  ShotRecord,
  ShotStatus,
  SimEvent,
  SiteState,
  ThreatEntity,
  Vec2,
} from './types';

export class SimWorld {
  public readonly seed: number;
  public readonly level: LevelSpec;
  public readonly terrain: TerrainData;
  public readonly rng: SeededRng;

  public timeS = 0;
  public sites: SiteState[] = [];
  public stock: Record<InterceptorId, number>;
  public threats: ThreatEntity[] = [];
  public interceptors: InterceptorEntity[] = [];
  public shots: ShotRecord[] = [];
  public events: SimEvent[] = [];
  public scheduledSpawns: ScheduledSpawn[] = [];
  public ended = false;
  public victory = false;
  public score: ScoreBreakdown | null = null;

  private nextThreatNum = 1;
  private nextInterceptorNum = 1;
  private endlessWaveTimerS = 38;
  private endlessWaveCount = 0;

  constructor(levelId = 1, seed: number = SIM_CFG.DEFAULT_SEED) {
    this.seed = seed >>> 0;
    this.level = LEVELS.find((l) => l.id === levelId) ?? LEVELS[0];
    this.rng = new SeededRng(this.seed ^ (this.level.seedOffset * 7919));
    this.terrain = generateTerrain(this.seed + this.level.seedOffset);

    this.stock = {
      '40n6': INTERCEPTORS['40n6'].defaultStock,
      '48n6': INTERCEPTORS['48n6'].defaultStock,
      '9m96e2': INTERCEPTORS['9m96e2'].defaultStock,
      '9m96e': INTERCEPTORS['9m96e'].defaultStock,
      akash: INTERCEPTORS.akash.defaultStock,
      akash_ng: INTERCEPTORS.akash_ng.defaultStock,
      pad: INTERCEPTORS.pad.defaultStock,
      ashwin: INTERCEPTORS.ashwin.defaultStock,
    };

    // Instantiate sites grounded on the terrain heightmap
    this.sites = THEATRE_SITES.map((bp) => {
      const groundY = sampleTerrainHeight(this.terrain, bp.xM);
      const reloadTimers: Record<string, number> = {};
      if (bp.interceptors) {
        for (const id of bp.interceptors) reloadTimers[id] = 0;
      }
      return {
        id: bp.id,
        name: bp.name,
        kind: bp.kind,
        x: bp.xM,
        y: groundY,
        mastHeightM: bp.mastHeightM ?? 20,
        hp: bp.maxHp,
        maxHp: bp.maxHp,
        valueScore: bp.valueScore,
        destroyed: false,
        hasRadar: Boolean(bp.radarRangeM),
        radarOn: true,
        radarRangeM: bp.radarRangeM ?? 0,
        radarKind: bp.radarKind,
        sweepAngle: this.rng.range(0, Math.PI * 2),
        isBattery: bp.kind === 'battery',
        batteryState: bp.kind === 'battery' ? 'READY' : 'EMPTY',
        availableInterceptors: bp.interceptors ? [...bp.interceptors] : [],
        fireChannelsTotal: bp.fireChannels ?? 0,
        fireChannelsUsed: 0,
        reloadTimers,
        salvoQueue: [],
        spriteKey: bp.spriteKey,
      };
    });

    // Build wave schedule from level data
    for (const w of this.level.waves) {
      for (let i = 0; i < w.count; i++) {
        this.scheduledSpawns.push({
          timeS: w.timeS + i * w.spacingS,
          type: w.type,
          entryAltM: w.entryAltM + this.rng.range(-0.08, 0.08) * Math.max(400, w.entryAltM),
          entryXM: (w.entryXM ?? 510_000) + this.rng.range(-12_000, 12_000),
          targetSiteId: w.targetSiteId ?? 'airbase_1',
          withDecoys: Boolean(w.withDecoys),
          spawned: false,
        });
      }
    }
    this.scheduledSpawns.sort((a, b) => a.timeS - b.timeS);
  }

  public drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events;
    this.events = [];
    return copy;
  }

  public getBatteryForInterceptor(specId: InterceptorId): SiteState | null {
    const spec = INTERCEPTORS[specId];
    return (
      this.sites.find((s) => s.isBattery && s.availableInterceptors.includes(spec.id)) ??
      null
    );
  }

  public toggleRadar(siteId: string, forceState?: boolean): boolean {
    const site = this.sites.find((s) => s.id === siteId && s.hasRadar && !s.destroyed);
    if (!site) return false;
    site.radarOn = forceState !== undefined ? forceState : !site.radarOn;
    return site.radarOn;
  }

  public setAllRadars(on: boolean): void {
    for (const s of this.sites) {
      if (s.hasRadar && !s.destroyed) s.radarOn = on;
    }
  }

  /**
   * Spawns a threat directly (used by waves, tests, and weapon releases).
   */
  public spawnThreat(
    type: ThreatType,
    xM: number,
    altM: number,
    targetSiteId?: string,
    opts?: { vx?: number; vy?: number; withDecoys?: boolean }
  ): ThreatEntity {
    const spec = THREATS[type];
    const groundY = sampleTerrainHeight(this.terrain, xM);
    const y = Math.max(groundY + 60, altM);
    const targetSite =
      this.sites.find((s) => s.id === targetSiteId && !s.destroyed) ??
      this.sites.find((s) => !s.destroyed) ??
      this.sites[0];
    const id = `thr_${this.nextThreatNum}`;
    const trackId = this.nextThreatNum++;

    let vx = opts?.vx ?? -spec.cruiseSpeedMS;
    let vy = opts?.vy ?? 0;

    if (type === 'ballistic' && opts?.vx === undefined) {
      // Solve ballistic trajectory from (xM, y) to targetSite with desired apex/time
      const dx = (targetSite?.x ?? 40_000) - xM;
      const apex = Math.max(y + 12_000, 108_000 + this.rng.range(0, 18_000));
      const g = WORLD.GRAVITY;
      const vyUp = Math.sqrt(Math.max(0, 2 * g * (apex - y)));
      const tUp = vyUp / g;
      const targetGround = targetSite?.y ?? 100;
      const tDown = Math.sqrt(Math.max(10, (2 * (apex - targetGround)) / g));
      const tTotal = Math.max(30, tUp + tDown);
      vx = dx / tTotal;
      vy = vyUp * 0.85;
    }

    const heading = Math.atan2(vy, vx);
    const entity: ThreatEntity = {
      id,
      trackId,
      type,
      spriteKey: type === 'ballistic' || type === 'decoy' ? 'ballistic' : type === 'cruise' || type === 'arm' ? 'cruise' : undefined,
      x: xM,
      y,
      prevX: xM,
      prevY: y,
      vx,
      vy,
      heading,
      roll: vx <= 0 ? -1 : 1,
      hp: spec.hp,
      maxHp: spec.hp,
      rcsM2: spec.rcsM2,
      lengthM: spec.lengthM,
      massKg: spec.massKg,
      targetSiteId: targetSite?.id ?? 'city_alpha',
      behaviour: 'ingress',
      stateTimer: 0,
      weaponReleased: false,
      decoyReleased: !opts?.withDecoys,
      countermeasureCooldownS: 2.0,
      evadeCooldownS: 0,
      damageSmoke: false,
      alive: true,
      leaked: false,
      ageS: 0,
      phaseAngle: this.rng.range(0, Math.PI * 2),
      targetAltM: y - groundY,
      attackLoopProgress: 0,
      targetRoll: -1,
      track: {
        id: trackId,
        threatId: id,
        state: 'UNDETECTED',
        detectedTimeS: 0,
        trackedTimeS: 0,
        x: xM,
        y,
        vx,
        vy,
        lastSeenTimeS: -999,
        lostFadeS: 0,
        signalStrength: 0,
        timeToImpactS: Math.abs(xM - (targetSite?.x ?? 30_000)) / Math.max(50, Math.abs(vx)),
        targetSiteId: targetSite?.id ?? null,
        typeKnown: false,
        threatType: type,
        rcsEstimate: spec.rcsM2,
      },
    };
    this.threats.push(entity);
    return entity;
  }

  /**
   * Issues a launch order (1 or salvo of 2) against a threat track.
   * Returns true if accepted (immediate first missile launched).
   */
  public launchInterceptor(specId: InterceptorId, targetId: string, salvoCount = 1): boolean {
    const bat = this.getBatteryForInterceptor(specId);
    const threat = this.threats.find((t) => t.id === targetId && t.alive);
    if (!bat || bat.destroyed || !threat) return false;

    const spec = INTERCEPTORS[specId];
    const hasTrack =
      threat.track.state === 'PLOT' ||
      threat.track.state === 'TRACKED' ||
      threat.track.state === 'IDENTIFIED';
    if (!hasTrack) return false;
    if (this.stock[specId] <= 0) return false;
    if ((bat.reloadTimers[specId] ?? 0) > 0) return false;
    if (bat.fireChannelsUsed >= bat.fireChannelsTotal) return false;

    const count = Math.max(1, Math.min(SIM_CFG.SALVO_SIZE_MAX, salvoCount));
    const canQueue = Math.min(
      count,
      this.stock[specId],
      bat.fireChannelsTotal - bat.fireChannelsUsed
    );
    if (canQueue <= 0) return false;

    // Fire the first missile immediately
    this.spawnInterceptor(specId, bat, threat);

    // Queue follow-up salvo round if requested
    if (canQueue === 2) {
      this.stock[specId] -= 1;
      bat.fireChannelsUsed += 1;
      bat.salvoQueue.push({
        interceptorId: specId,
        targetId: threat.id,
        delayS: spec.salvoIntervalS,
      });
    }

    bat.reloadTimers[specId] = spec.reloadTimeS;
    bat.batteryState = 'LAUNCHING';
    return true;
  }

  private spawnInterceptor(
    specId: InterceptorId,
    bat: SiteState,
    threat: ThreatEntity,
    fromSalvoQueue = false
  ): InterceptorEntity {
    const spec = INTERCEPTORS[specId];
    if (!fromSalvoQueue) {
      this.stock[specId] -= 1;
      bat.fireChannelsUsed += 1;
    }

    const isCold = spec.launchStyle === 'cold';
    const launchX = bat.x + this.rng.range(-45, 45);
    const launchY = bat.y + 18;
    const tx = threat.track.x || threat.x;
    const ty = threat.track.y || threat.y;
    const dx = tx - launchX;
    const dy = Math.max(200, ty - launchY);

    let initHeading: number;
    let initVx: number;
    let initVy: number;
    let initPhase: InterceptorEntity['phase'];

    if (isCold) {
      // S-400 cold launch ejects vertically straight out of canister!
      initHeading = Math.PI * 0.5;
      initVx = 0;
      initVy = spec.ejectSpeedMS;
      initPhase = 'eject';
    } else {
      // Hot launch fires angled along rail toward climb angle
      const directAngle = Math.atan2(dy, dx);
      const climbRad = (spec.climbAngleDeg * Math.PI) / 180;
      initHeading = Math.max(climbRad * 0.65, Math.min(Math.PI * 0.44, directAngle));
      if (dx < 0) initHeading = Math.PI - initHeading;
      initVx = Math.cos(initHeading) * 38;
      initVy = Math.sin(initHeading) * 38;
      initPhase = 'boost';
    }

    const id = `int_${this.nextInterceptorNum++}`;
    const missile: InterceptorEntity = {
      id,
      specId,
      batteryId: bat.id,
      targetId: threat.id,
      x: launchX,
      y: launchY,
      prevX: launchX,
      prevY: launchY,
      vx: initVx,
      vy: initVy,
      heading: initHeading,
      massKg: spec.dryMassKg + spec.fuelMassKg,
      fuelKg: spec.fuelMassKg,
      phase: initPhase,
      phaseTimeS: 0,
      ageS: 0,
      boosterSeparated: false,
      tiltAngleRad: initHeading,
      desiredHeadingRad: initHeading,
      alive: true,
      trackLostTimerS: 0,
      lastTargetX: tx,
      lastTargetY: ty,
      lastTargetVx: threat.track.vx || threat.vx,
      lastTargetVy: threat.track.vy || threat.vy,
      closestDistM: Infinity,
      inTerminal: false,
      gLoad: 0,
      mach: 0,
      rangeToTargetM: Math.hypot(tx - launchX, ty - launchY),
      timeToInterceptS: 10,
      predictedX: tx,
      predictedY: ty,
      thrustFraction: isCold ? 0.1 : 1.0,
    };

    this.interceptors.push(missile);
    this.events.push({
      type: 'launch',
      interceptorId: id,
      specId,
      batteryId: bat.id,
      x: launchX,
      y: launchY,
      heading: initHeading,
      launchStyle: spec.launchStyle,
    });
    return missile;
  }

  public selfDestructInterceptor(interceptorId: string, reason = 'Manual self-destruct'): boolean {
    const m = this.interceptors.find((i) => i.id === interceptorId && i.alive);
    if (!m) return false;
    this.destroyInterceptor(m, 'selfDestruct', reason, m.closestDistM);
    return true;
  }

  private destroyInterceptor(
    m: InterceptorEntity,
    hitKind: 'kill' | 'damage' | 'miss' | 'selfDestruct',
    reason: string,
    missDistanceM: number,
    target?: ThreatEntity
  ): void {
    if (!m.alive) return;
    m.alive = false;
    m.selfDestructReason = reason;
    const spec = INTERCEPTORS[m.specId];

    // Free battery fire channel
    const bat = this.sites.find((s) => s.id === m.batteryId);
    if (bat && bat.fireChannelsUsed > 0) {
      bat.fireChannelsUsed -= 1;
    }

    const threatType = target?.type ?? this.threats.find((t) => t.id === m.targetId)?.type ?? 'jet';
    this.shots.push({
      interceptorId: m.specId,
      threatId: m.targetId,
      threatType,
      result: hitKind === 'kill' ? 'hit' : hitKind === 'damage' ? 'damage' : 'miss',
      reason,
      cost: spec.cost,
      missDistanceM,
      launchTimeS: Math.max(0, this.timeS - m.ageS),
      endTimeS: this.timeS,
    });

    this.events.push({
      type: 'detonate',
      entityId: m.id,
      x: m.x,
      y: m.y,
      radiusM: hitKind === 'selfDestruct' ? spec.lethalRadiusM * 0.7 : spec.lethalRadiusM * 1.35,
      altM: m.y,
      hitKind,
      targetId: target?.id,
      targetCategory: target ? THREATS[target.type].category : undefined,
      targetSpriteKey: target?.spriteKey,
      targetHeading: target?.heading,
      targetRoll: target?.roll,
      targetVx: target?.vx,
      targetVy: target?.vy,
      targetLengthM: target?.lengthM,
      hitOffset: target ? { x: m.x - target.x, y: m.y - target.y } : undefined,
    });
  }

  /**
   * Computes a fast headless firing solution for every interceptor type against the given track.
   * Powers Section 10's launch panel with real physics-based intercept prediction & kill chance.
   */
  public predictEngagement(specId: InterceptorId, targetId: string): PredictionResult {
    const spec = INTERCEPTORS[specId];
    const bat = this.getBatteryForInterceptor(specId);
    const threat = this.threats.find((t) => t.id === targetId && t.alive);
    const stock = this.stock[specId];
    const reloadLeftS = bat ? Math.max(0, bat.reloadTimers[specId] ?? 0) : 0;
    const channelsFree = bat ? Math.max(0, bat.fireChannelsTotal - bat.fireChannelsUsed) : 0;
    const channelsTotal = bat?.fireChannelsTotal ?? spec.fireChannels;

    const baseResult: PredictionResult = {
      interceptorId: specId,
      batteryId: bat?.id ?? null,
      status: 'NO TRACK',
      canLaunch: false,
      killChance: 0,
      timeToInterceptS: 0,
      interceptPoint: null,
      rangeKm: 0,
      stock,
      reloadLeftS,
      channelsFree,
      channelsTotal,
      trajectory: [],
    };

    if (!bat || bat.destroyed || !threat) return baseResult;

    const tr = threat.track;
    const hasTrack = tr.state === 'PLOT' || tr.state === 'TRACKED' || tr.state === 'IDENTIFIED';
    if (!hasTrack) {
      baseResult.status = 'NO TRACK';
      return baseResult;
    }

    const distM = Math.hypot(tr.x - bat.x, tr.y - bat.y);
    const rangeKm = distM / 1000;
    baseResult.rangeKm = rangeKm;

    // Envelope checks
    let status: ShotStatus = 'GOOD SHOT';
    if (stock <= 0) {
      status = 'EMPTY';
    } else if (reloadLeftS > 0.05) {
      status = 'RELOADING';
    } else if (channelsFree <= 0) {
      status = 'NO CHANNEL';
    } else if (rangeKm > spec.rangeKm || rangeKm < spec.minRangeKm) {
      status = 'OUT OF RANGE';
    } else if (tr.y < spec.minAltM * 0.85) {
      status = 'TOO LOW';
    } else if (tr.y > spec.maxAltM * 1.08) {
      status = 'TOO HIGH';
    }

    // Run lightweight forward simulation using real flight model
    const simM: InterceptorEntity = {
      id: 'pred',
      specId,
      batteryId: bat.id,
      targetId: threat.id,
      x: bat.x,
      y: bat.y + 18,
      prevX: bat.x,
      prevY: bat.y + 18,
      vx: spec.launchStyle === 'cold' ? 0 : Math.cos((spec.climbAngleDeg * Math.PI) / 180) * 38,
      vy: spec.launchStyle === 'cold' ? spec.ejectSpeedMS : Math.sin((spec.climbAngleDeg * Math.PI) / 180) * 38,
      heading: spec.launchStyle === 'cold' ? Math.PI * 0.5 : (spec.climbAngleDeg * Math.PI) / 180,
      massKg: spec.dryMassKg + spec.fuelMassKg,
      fuelKg: spec.fuelMassKg,
      phase: spec.launchStyle === 'cold' ? 'eject' : 'boost',
      phaseTimeS: 0,
      ageS: 0,
      boosterSeparated: false,
      tiltAngleRad: 0,
      desiredHeadingRad: 0,
      alive: true,
      trackLostTimerS: 0,
      lastTargetX: tr.x,
      lastTargetY: tr.y,
      lastTargetVx: tr.vx,
      lastTargetVy: tr.vy,
      closestDistM: Infinity,
      inTerminal: false,
      gLoad: 0,
      mach: 0,
      rangeToTargetM: distM,
      timeToInterceptS: 10,
      predictedX: tr.x,
      predictedY: tr.y,
      thrustFraction: 1,
    };

    let tx = tr.x;
    let ty = tr.y;
    const tvx = tr.vx;
    const tvy = tr.vy;
    const dt = SIM_CFG.PREDICT_DT;
    const traj: Vec2[] = [{ x: simM.x, y: simM.y }];
    let intercepted = false;
    let closest = Infinity;
    let tHit = 0;
    let hitPt: Vec2 | null = null;

    for (let step = 1; step <= SIM_CFG.PREDICT_MAX_STEPS; step++) {
      const prevTx = tx;
      const prevTy = ty;
      tx += tvx * dt;
      // Approximate ballistic gravity during prediction for ballistic threats
      const vyNow = tr.threatType === 'ballistic' || tr.threatType === 'decoy' ? tvy - WORLD.GRAVITY * (step * dt) : tvy;
      ty = Math.max(40, ty + vyNow * dt);

      stepInterceptorFlight(simM, spec, dt, tx, ty, tvx, vyNow, true);
      if (step % 6 === 0) traj.push({ x: simM.x, y: simM.y });

      const ca = closestApproachWithinStep(simM.prevX, simM.prevY, simM.x, simM.y, prevTx, prevTy, tx, ty);
      if (ca.distance < closest) {
        closest = ca.distance;
        hitPt = { x: ca.bx, y: ca.by };
        tHit = step * dt;
      }

      if (ca.distance <= spec.damageRadiusM * 1.4 || (ca.distance > closest + 1500 && step > 20)) {
        if (ca.distance <= spec.damageRadiusM * 1.8) {
          intercepted = true;
          traj.push({ x: ca.ax, y: ca.ay });
        }
        break;
      }

      if (simM.ageS > spec.maxFlightTimeS || simM.y < 10) break;
    }

    // Determine shot quality & kill probability from envelope + simulation geometry
    if (status === 'GOOD SHOT') {
      const rangeFrac = rangeKm / spec.rangeKm;
      const isOptimalType =
        (tr.threatType === 'ballistic' || tr.threatType === 'decoy')
          ? spec.antiBallistic
          : true;

      if (!intercepted && closest > spec.damageRadiusM * 4.5) {
        status = 'OUT OF RANGE';
      } else if (rangeFrac > 0.78 || (!isOptimalType && tr.threatType === 'ballistic') || (hitPt && hitPt.y > spec.maxAltM * 1.06)) {
        status = 'MARGINAL';
      }
    }

    let killChance = 0;
    if (status === 'GOOD SHOT') {
      const rangeFrac = Math.min(1, rangeKm / spec.rangeKm);
      const trackBonus = tr.state === 'IDENTIFIED' ? 0.08 : tr.state === 'TRACKED' ? 0.04 : -0.05;
      const agilityBonus = Math.min(0.08, spec.maxG / 500);
      killChance = Math.max(0.68, Math.min(0.94, 0.88 - rangeFrac * 0.16 + trackBonus + agilityBonus));
    } else if (status === 'MARGINAL') {
      killChance = Math.max(0.28, Math.min(0.55, intercepted ? 0.48 : 0.34));
    }

    baseResult.status = status;
    baseResult.canLaunch =
      stock > 0 &&
      reloadLeftS <= 0.05 &&
      channelsFree > 0 &&
      hasTrack;
    baseResult.killChance = killChance;
    baseResult.timeToInterceptS = tHit;
    baseResult.interceptPoint = hitPt;
    baseResult.trajectory = traj;
    return baseResult;
  }

  public getAllPredictions(targetId: string): PredictionResult[] {
    return INTERCEPTOR_ORDER.map((id) => this.predictEngagement(id, targetId));
  }

  /**
   * Advances simulation by one fixed step (default 1/120 s).
   */
  public step(dt = WORLD.FIXED_DT): void {
    if (this.ended) return;
    this.timeS += dt;

    // 1. Spawn scheduled waves
    for (const s of this.scheduledSpawns) {
      if (!s.spawned && this.timeS >= s.timeS) {
        s.spawned = true;
        this.spawnThreat(s.type, s.entryXM, s.entryAltM, s.targetSiteId, {
          withDecoys: s.withDecoys,
        });
      }
    }

    // Endless mode wave generator
    if (this.level.isEndless && this.timeS >= this.endlessWaveTimerS) {
      this.endlessWaveCount++;
      this.endlessWaveTimerS = this.timeS + Math.max(24, 42 - this.endlessWaveCount * 2);
      const pool: ThreatType[] = ['jet', 'cruise', 'helicopter', 'drone', 'bomber', 'arm', 'ballistic'];
      const chosen = pool[Math.floor(this.rng.next() * Math.min(pool.length, 3 + this.endlessWaveCount))];
      const cnt = chosen === 'drone' ? 4 : chosen === 'ballistic' ? 1 : 2;
      const targetSite = this.rng.pick(this.sites.filter((st) => !st.destroyed));
      for (let i = 0; i < cnt; i++) {
        this.scheduledSpawns.push({
          timeS: this.timeS + i * 5,
          type: chosen,
          entryAltM: this.rng.range(THREATS[chosen].defaultAltMinM, THREATS[chosen].defaultAltMaxM),
          entryXM: chosen === 'ballistic' ? 565_000 : chosen === 'helicopter' ? 355_000 : 495_000,
          targetSiteId: targetSite?.id ?? 'city_alpha',
          withDecoys: chosen === 'ballistic' && this.endlessWaveCount >= 2,
          spawned: false,
        });
      }
    }

    // 2. Battery reload timers & salvo queues
    for (const bat of this.sites) {
      if (!bat.isBattery) continue;
      if (bat.destroyed) {
        bat.batteryState = 'DESTROYED';
        bat.salvoQueue.length = 0;
        continue;
      }

      let anyReloading = false;
      let anyStock = false;
      for (const id of bat.availableInterceptors) {
        if (this.stock[id] > 0) anyStock = true;
        if ((bat.reloadTimers[id] ?? 0) > 0) {
          bat.reloadTimers[id] = Math.max(0, bat.reloadTimers[id] - dt);
          if (bat.reloadTimers[id] > 0) anyReloading = true;
        }
      }

      for (let i = bat.salvoQueue.length - 1; i >= 0; i--) {
        const q = bat.salvoQueue[i];
        q.delayS -= dt;
        if (q.delayS <= 0) {
          bat.salvoQueue.splice(i, 1);
          const thr = this.threats.find((t) => t.id === q.targetId && t.alive);
          if (thr) {
            this.spawnInterceptor(q.interceptorId, bat, thr, true);
          } else {
            // Refund stock & channel if target died before second shot
            this.stock[q.interceptorId] += 1;
            bat.fireChannelsUsed = Math.max(0, bat.fireChannelsUsed - 1);
          }
        }
      }

      if (bat.salvoQueue.length > 0) bat.batteryState = 'LAUNCHING';
      else if (anyReloading) bat.batteryState = 'RELOADING';
      else if (!anyStock) bat.batteryState = 'EMPTY';
      else bat.batteryState = 'READY';
    }

    // 3. Step threats
    for (const threat of this.threats) {
      if (!threat.alive) continue;

      let closestM = Infinity;
      for (const m of this.interceptors) {
        if (m.alive && m.targetId === threat.id) {
          const d = Math.hypot(m.x - threat.x, m.y - threat.y);
          if (d < closestM) closestM = d;
        }
      }

      const res = stepThreat(threat, this.terrain, this.sites, dt, closestM);

      if (res.dropCountermeasure) {
        this.events.push({
          type: 'countermeasure',
          x: threat.x,
          y: threat.y,
          vx: threat.vx * 0.4,
          vy: threat.vy * 0.2 - 18,
        });
      }

      if (res.releaseWeapon === 'bomb') {
        this.spawnThreat('bomb', threat.x, threat.y - 40, threat.targetSiteId, {
          vx: threat.vx,
          vy: threat.vy - 12,
        });
        this.events.push({
          type: 'weaponRelease',
          threatId: threat.id,
          x: threat.x,
          y: threat.y,
          vx: threat.vx,
          vy: threat.vy,
          kind: 'bomb',
        });
      } else if (res.releaseWeapon === 'decoy') {
        this.spawnThreat('decoy', threat.x + 120, threat.y - 60, threat.targetSiteId, {
          vx: threat.vx * 0.99 + this.rng.range(-25, 25),
          vy: threat.vy + this.rng.range(-20, 20),
        });
        this.events.push({
          type: 'weaponRelease',
          threatId: threat.id,
          x: threat.x,
          y: threat.y,
          vx: threat.vx,
          vy: threat.vy,
          kind: 'decoy',
        });
      } else if (res.releaseWeapon === 'arm') {
        this.spawnThreat('arm', threat.x - 40, threat.y - 60, 'ew_radar', {
          vx: -620,
          vy: -40,
        });
        this.events.push({
          type: 'weaponRelease',
          threatId: threat.id,
          x: threat.x,
          y: threat.y,
          vx: threat.vx,
          vy: threat.vy,
          kind: 'arm',
        });
      }

      if (res.impactedSiteId) {
        const site = this.sites.find((s) => s.id === res.impactedSiteId);
        if (site && !site.destroyed) {
          const dmg = THREATS[threat.type].damageToSite;
          site.hp = Math.max(0, site.hp - dmg);
          const destroyed = site.hp <= 0;
          if (destroyed) {
            site.destroyed = true;
            site.radarOn = false;
            if (site.isBattery) site.batteryState = 'DESTROYED';
          }
          this.events.push({
            type: 'siteHit',
            siteId: site.id,
            x: site.x,
            y: site.y,
            damage: dmg,
            destroyed,
          });
          this.events.push({
            type: 'detonate',
            entityId: threat.id,
            x: threat.x,
            y: threat.y,
            radiusM: dmg * 18,
            altM: threat.y,
            hitKind: 'impact',
          });
        }
        threat.alive = false;
        threat.leaked = threat.type !== 'decoy';
      } else if (res.hitGround) {
        const wasFalling = threat.behaviour === 'falling';
        if (!wasFalling && threat.type !== 'decoy') {
          threat.leaked = threat.x < 210_000;
        }
        threat.alive = false;
        this.events.push({
          type: 'detonate',
          entityId: threat.id,
          x: threat.x,
          y: threat.y,
          radiusM: wasFalling ? 320 : 200,
          altM: threat.y,
          hitKind: 'impact',
        });
      } else if (res.exitedWorld) {
        threat.alive = false;
      }
    }

    // 4. Radar detection & track states
    updateRadarsAndTracks(this.terrain, this.sites, this.threats, this.timeS, dt, (kind, thr) => {
      if (kind === 'new') {
        this.events.push({ type: 'trackNew', threatId: thr.id, trackId: thr.trackId, x: thr.x, y: thr.y });
      } else if (kind === 'state') {
        this.events.push({ type: 'trackState', threatId: thr.id, state: thr.track.state });
      } else {
        this.events.push({ type: 'trackLost', threatId: thr.id, x: thr.x, y: thr.y });
      }
    });

    // 5. Step interceptors + segment-to-segment fuze
    for (const m of this.interceptors) {
      if (!m.alive) continue;
      const spec = INTERCEPTORS[m.specId];
      const target = this.threats.find((t) => t.id === m.targetId && t.alive);
      const hasTrack = Boolean(
        target &&
          (target.track.state === 'PLOT' ||
            target.track.state === 'TRACKED' ||
            target.track.state === 'IDENTIFIED')
      );

      const flightOut = stepInterceptorFlight(
        m,
        spec,
        dt,
        target?.track.x ?? m.lastTargetX,
        target?.track.y ?? m.lastTargetY,
        target?.track.vx ?? m.lastTargetVx,
        target?.track.vy ?? m.lastTargetVy,
        hasTrack
      );

      if (flightOut.boosterSep) {
        this.events.push({
          type: 'boosterSep',
          interceptorId: m.id,
          x: m.x,
          y: m.y,
          vx: m.vx * 0.72,
          vy: m.vy * 0.72 - 18,
          heading: m.heading,
        });
      }
      if (flightOut.motorIgnite) {
        this.events.push({
          type: 'motorIgnite',
          interceptorId: m.id,
          x: m.x,
          y: m.y,
          heading: m.heading,
        });
      }

      // Segment-to-segment closest approach against target (and opportunistic hit on nearby threats)
      let hitHandled = false;
      if (target && target.alive && m.ageS > 0.6) {
        const ca = closestApproachWithinStep(
          m.prevX,
          m.prevY,
          m.x,
          m.y,
          target.prevX,
          target.prevY,
          target.x,
          target.y
        );
        if (ca.distance < m.closestDistM) m.closestDistM = ca.distance;

        if (ca.distance <= spec.lethalRadiusM) {
          m.x = ca.ax;
          m.y = ca.ay;
          target.hp = 0;
          target.alive = false;
          this.destroyInterceptor(m, 'kill', 'Direct kill', ca.distance, target);
          hitHandled = true;
        } else if (ca.distance <= spec.damageRadiusM && m.inTerminal) {
          // Near miss: damage aircraft (falls tumbling) or destroy fragile missile/drone
          m.x = ca.ax;
          m.y = ca.ay;
          if (target.type === 'drone' || target.type === 'cruise' || target.type === 'bomb' || target.type === 'decoy') {
            target.alive = false;
            this.destroyInterceptor(m, 'kill', 'Proximity kill', ca.distance, target);
          } else {
            target.hp = Math.max(0, target.hp - 55);
            target.damageSmoke = true;
            target.behaviour = 'falling';
            this.destroyInterceptor(m, 'damage', 'Proximity damage', ca.distance, target);
          }
          hitHandled = true;
        }
      }

      if (hitHandled) continue;

      // Ground collision check
      const groundY = sampleTerrainHeight(this.terrain, m.x);
      if (m.y <= groundY && m.ageS > 1.2) {
        m.y = groundY;
        this.destroyInterceptor(m, 'miss', 'Terrain impact', m.closestDistM);
        continue;
      }

      // Self-destruct conditions (out of energy, track dropped, flight timeout, passed target)
      const speed = Math.hypot(m.vx, m.vy);
      if (m.ageS > spec.maxFlightTimeS + SIM_CFG.SELF_DESTRUCT_MAX_FLIGHT_EXTRA_S) {
        this.destroyInterceptor(m, 'selfDestruct', 'Max flight time', m.closestDistM);
      } else if (m.phase === 'coast' && speed < SIM_CFG.SELF_DESTRUCT_MIN_SPEED_M_S && m.ageS > 6) {
        this.destroyInterceptor(m, 'selfDestruct', 'Out of energy', m.closestDistM);
      } else if (m.trackLostTimerS > SIM_CFG.SELF_DESTRUCT_TIME_NO_TRACK_S) {
        this.destroyInterceptor(m, 'selfDestruct', 'Track lost', m.closestDistM);
      } else if (!target && m.ageS > 3) {
        this.destroyInterceptor(m, 'selfDestruct', 'Target neutralized', m.closestDistM);
      } else if (m.inTerminal && target && m.rangeToTargetM > m.closestDistM + 3_500 && m.closestDistM < 8_000) {
        this.destroyInterceptor(m, 'miss', 'Overshot target', m.closestDistM);
      } else if (m.x < -15_000 || m.x > WORLD.WIDTH_M + 25_000 || m.y > WORLD.HEIGHT_M + 25_000) {
        this.destroyInterceptor(m, 'selfDestruct', 'Left theatre', m.closestDistM);
      }
    }

    // 6. Check victory / defeat conditions (skip in endless until core sites lost)
    const cityDestroyed = this.sites.find((s) => s.id === 'city_alpha')?.destroyed;
    const hqDestroyed = this.sites.find((s) => s.id === 'cmd_hq')?.destroyed;
    const allSpawnsDone = this.scheduledSpawns.every((s) => s.spawned);
    const anyAliveThreats = this.threats.some((t) => t.alive && t.behaviour !== 'falling' && t.behaviour !== 'egress');
    const anyAliveInterceptors = this.interceptors.some((m) => m.alive);

    if (cityDestroyed && hqDestroyed) {
      this.ended = true;
      this.victory = false;
      this.score = computeScore(this.sites, this.threats, this.shots);
      this.events.push({ type: 'levelEnd', victory: false, score: this.score.totalScore });
    } else if (!this.level.isEndless && allSpawnsDone && !anyAliveThreats && !anyAliveInterceptors && this.timeS > 4) {
      this.ended = true;
      this.victory = true;
      this.score = computeScore(this.sites, this.threats, this.shots);
      this.events.push({ type: 'levelEnd', victory: true, score: this.score.totalScore });
    }
  }

  public getCurrentScore(): ScoreBreakdown {
    return computeScore(this.sites, this.threats, this.shots);
  }
}
