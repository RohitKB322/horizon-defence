import { WORLD } from '../data/constants';
import type { InterceptorSpec } from '../data/interceptors';
import { dragForce, dynamicPressure, speedToMach } from './atmosphere';
import { angleDiff, predictInterceptPoint, proportionalNavigationAccel } from './guidance';
import type { InterceptorEntity } from './types';

export interface FlightStepOutput {
  boosterSep: boolean;
  motorIgnite: boolean;
}

/**
 * Computes maximum lateral acceleration (m/s²) available from aerodynamics + exo thrusters.
 * Slow coasting missiles lose aero turn authority in thin air; PAD/Ashwin keep side-thruster g.
 */
export function availableLateralAccelMS2(
  spec: InterceptorSpec,
  speedMS: number,
  altM: number
): number {
  const q = dynamicPressure(speedMS, altM);
  const aeroFactor = Math.min(1, q / Math.max(1, spec.refQForMaxG));
  const aeroG = spec.maxG * aeroFactor;
  const totalG = Math.min(spec.maxG, Math.max(aeroG, spec.exoThrusterG));
  return totalG * WORLD.GRAVITY;
}

/**
 * Steps a single interceptor forward by `dt` seconds using realistic flight physics.
 * Pure function mutating `m` in place (also usable in headless trajectory prediction!).
 */
export function stepInterceptorFlight(
  m: InterceptorEntity,
  spec: InterceptorSpec,
  dt: number,
  targetX: number,
  targetY: number,
  targetVx: number,
  targetVy: number,
  hasTargetTrack: boolean
): FlightStepOutput {
  let boosterSep = false;
  let motorIgnite = false;

  m.prevX = m.x;
  m.prevY = m.y;
  m.ageS += dt;
  m.phaseTimeS += dt;

  // Update target estimate if tracked, otherwise dead-reckon
  if (hasTargetTrack) {
    m.lastTargetX = targetX;
    m.lastTargetY = targetY;
    m.lastTargetVx = targetVx;
    m.lastTargetVy = targetVy;
    m.trackLostTimerS = 0;
  } else {
    m.lastTargetX += m.lastTargetVx * dt;
    m.lastTargetY = Math.max(30, m.lastTargetY + m.lastTargetVy * dt);
    m.trackLostTimerS += dt;
  }

  // Approximate average cruise speed for midcourse lead prediction
  const curSpeed = Math.hypot(m.vx, m.vy);
  const estAvgSpeed = Math.max(
    curSpeed * 0.95,
    spec.peakMach * WORLD.SPEED_OF_SOUND_SL * (m.phase === 'coast' ? 0.6 : 0.76)
  );
  const pred = predictInterceptPoint(
    m.x,
    m.y,
    estAvgSpeed,
    m.lastTargetX,
    m.lastTargetY,
    m.lastTargetVx,
    m.lastTargetVy,
    180
  );
  // Apply ballistic gravity drop compensation for exo-atmospheric interceptors
  const gravDropY =
    spec.antiBallistic && m.lastTargetY > 25_000 && Math.abs(m.lastTargetVx) > 700
      ? 0.5 * WORLD.GRAVITY * pred.tti * pred.tti * 0.85
      : 0;
  m.predictedX = pred.point.x;
  m.predictedY = Math.max(80, pred.point.y - gravDropY);
  const distToTarget = Math.hypot(m.lastTargetX - m.x, m.lastTargetY - m.y);
  m.rangeToTargetM = distToTarget;
  m.timeToInterceptS = pred.tti;

  // Compute thrust and fuel burn per phase
  const boostFuelTotal = spec.fuelMassKg * spec.boosterFuelShare;
  const sustainFuelTotal = spec.fuelMassKg * (1 - spec.boosterFuelShare);
  let thrustN = 0;
  let axGuide = 0;
  let ayGuide = 0;
  m.thrustFraction = 0;

  if (m.phase === 'eject') {
    // S-400 cold launch: missile popped straight up from vertical tube
    m.thrustFraction = 0.1;
    // Slight drag + gravity during hang
    if (m.phaseTimeS >= spec.ejectDurationS) {
      m.phase = 'tilt';
      m.phaseTimeS = 0;
    }
  } else if (m.phase === 'tilt') {
    // Attitude thrusters pitch missile toward predicted intercept vector
    const aimDx = m.predictedX - m.x;
    const aimDy = Math.max(100, m.predictedY - m.y);
    const desired = Math.atan2(aimDy, aimDx);
    m.desiredHeadingRad = desired;
    const diff = angleDiff(desired, m.heading);
    const maxTurn = 3.2 * dt; // rad/s tilt jet authority
    m.heading += Math.max(-maxTurn, Math.min(maxTurn, diff));
    m.thrustFraction = 0.2;

    if (m.phaseTimeS >= spec.tiltDurationS || Math.abs(diff) < 0.16) {
      m.phase = 'boost';
      m.phaseTimeS = 0;
      motorIgnite = true;
      // Ensure smooth initial forward velocity component along heading upon ignition
      const vMag = Math.max(curSpeed, 30);
      m.vx = Math.cos(m.heading) * vMag;
      m.vy = Math.sin(m.heading) * vMag;
    }
  } else {
    if (m.phase === 'boost') {
      thrustN = spec.boostThrustN;
      m.thrustFraction = 1.0;
      const burnRate = boostFuelTotal / Math.max(0.1, spec.boostDurationS);
      const burned = Math.min(m.fuelKg, burnRate * dt);
      m.fuelKg = Math.max(0, m.fuelKg - burned);
      if (m.phaseTimeS >= spec.boostDurationS || m.fuelKg <= sustainFuelTotal + 0.1) {
        m.phase = 'sustain';
        m.phaseTimeS = 0;
        if (!m.boosterSeparated && spec.boosterFuelShare > 0.5) {
          m.boosterSeparated = true;
          boosterSep = true;
        }
      }
    } else if (m.phase === 'sustain') {
      if (m.fuelKg > 0 && m.phaseTimeS < spec.sustainDurationS) {
        thrustN = spec.sustainThrustN;
        m.thrustFraction = 0.65;
        const burnRate = sustainFuelTotal / Math.max(0.1, spec.sustainDurationS);
        const burned = Math.min(m.fuelKg, burnRate * dt);
        m.fuelKg = Math.max(0, m.fuelKg - burned);
      } else {
        m.phase = 'coast';
        m.phaseTimeS = 0;
      }
    } else {
      thrustN = 0;
      m.thrustFraction = 0;
    }

    // Mass stays strictly positive
    m.massKg = Math.max(spec.dryMassKg, spec.dryMassKg + m.fuelKg);

    // Guidance logic
    const maxLatAccel = availableLateralAccelMS2(spec, curSpeed, m.y);
    m.inTerminal = distToTarget <= spec.terminalRangeM;

    if (m.inTerminal && m.ageS > 1.2) {
      // Terminal Proportional Navigation (N = 3..5)
      const pn = proportionalNavigationAccel(
        m.x,
        m.y,
        m.vx,
        m.vy,
        m.lastTargetX,
        m.lastTargetY,
        m.lastTargetVx,
        m.lastTargetVy,
        spec.pnNavGain,
        maxLatAccel
      );
      axGuide = pn.ax;
      ayGuide = pn.ay;
      m.gLoad = Math.hypot(axGuide, ayGuide) / WORLD.GRAVITY;
    } else {
      // Climb-out + lofted midcourse guidance toward predicted intercept point
      let aimX = m.predictedX;
      let aimY = m.predictedY;

      // Loft long-range air-defence missiles slightly above dense lower air (not ballistic warheads!)
      if (!spec.antiBallistic && distToTarget > 65_000 && m.y < Math.min(spec.maxAltM * 0.55, 22_000)) {
        const loftBoost = Math.min(12_000, (distToTarget - 65_000) * 0.12);
        aimY = Math.max(aimY, m.predictedY + loftBoost);
      }
      // Keep minimum terrain safety clearance early in midcourse so low targets behind hills stay reachable
      if (distToTarget > 6_000 && m.y < 1_800 && m.ageS < 18) {
        aimY = Math.max(aimY, 1_900);
      }

      const desiredAngle = Math.atan2(aimY - m.y, aimX - m.x);
      m.desiredHeadingRad = desiredAngle;
      const err = angleDiff(desiredAngle, m.heading);
      const speedSafe = Math.max(55, curSpeed);
      const desiredLatAccel = Math.max(-maxLatAccel, Math.min(maxLatAccel, err * speedSafe * 3.0));
      const ux = -Math.sin(m.heading);
      const uy = Math.cos(m.heading);
      axGuide = ux * desiredLatAccel;
      ayGuide = uy * desiredLatAccel;
      m.gLoad = Math.abs(desiredLatAccel) / WORLD.GRAVITY;
    }
  }

  // Mass strictly positive safeguard
  m.massKg = Math.max(spec.dryMassKg, spec.dryMassKg + Math.max(0, m.fuelKg));

  // Aerodynamic drag force opposing velocity
  const speed = Math.hypot(m.vx, m.vy);
  let axDrag = 0;
  let ayDrag = 0;
  if (speed > 0.1) {
    const fDrag = dragForce(speed, m.y, spec.dragCoeff, spec.refAreaM2);
    const aDrag = fDrag / m.massKg;
    axDrag = -(m.vx / speed) * aDrag;
    ayDrag = -(m.vy / speed) * aDrag;
  }

  // Thrust along missile nose heading
  const axThrust = (thrustN / m.massKg) * Math.cos(m.heading);
  const ayThrust = (thrustN / m.massKg) * Math.sin(m.heading);

  // Sum accelerations (gravity always acts downward)
  const ax = axThrust + axDrag + axGuide;
  const ay = ayThrust + ayDrag + ayGuide - WORLD.GRAVITY;

  m.vx += ax * dt;
  m.vy += ay * dt;

  // Enforce physical peak Mach ceiling smoothly via high-speed wave drag cap
  const newSpeed = Math.hypot(m.vx, m.vy);
  const maxSpeedMS = spec.peakMach * WORLD.SPEED_OF_SOUND_SL * 1.15;
  if (newSpeed > maxSpeedMS) {
    const scale = maxSpeedMS / newSpeed;
    m.vx *= scale;
    m.vy *= scale;
  }

  // Guard against NaN / Infinity
  if (!Number.isFinite(m.vx) || !Number.isFinite(m.vy)) {
    m.vx = 0;
    m.vy = 0;
  }

  m.x += m.vx * dt;
  m.y += m.vy * dt;

  // Align heading to velocity vector once flying under motor/coast
  if (m.phase !== 'eject' && m.phase !== 'tilt' && newSpeed > 25) {
    m.heading = Math.atan2(m.vy, m.vx);
  }

  m.mach = speedToMach(Math.hypot(m.vx, m.vy), m.y);
  if (distToTarget < m.closestDistM) {
    m.closestDistM = distToTarget;
  }

  return { boosterSep, motorIgnite };
}
