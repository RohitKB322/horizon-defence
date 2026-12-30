import { WORLD } from '../data/constants';

/**
 * Air density in kg/m³ using exponential model: rho = 1.225 * exp(-alt / 8500).
 * Clamped safely so it never returns NaN or negative values.
 */
export function airDensity(altM: number): number {
  const safeAlt = Number.isFinite(altM) ? Math.max(0, Math.min(WORLD.HEIGHT_M * 2, altM)) : 0;
  const rho = WORLD.RHO_SEA_LEVEL * Math.exp(-safeAlt / WORLD.SCALE_HEIGHT_M);
  return Number.isFinite(rho) && rho >= 0 ? rho : 0;
}

/**
 * Approximate ISA temperature in Kelvin (piecewise up to 150 km).
 */
export function airTemperatureK(altM: number): number {
  const h = Number.isFinite(altM) ? Math.max(0, altM) : 0;
  if (h <= 11_000) return 288.15 - 0.0065 * h;
  if (h <= 20_000) return 216.65;
  if (h <= 32_000) return 216.65 + 0.001 * (h - 20_000);
  if (h <= 47_000) return 228.65 + 0.0028 * (h - 32_000);
  if (h <= 51_000) return 270.65;
  if (h <= 71_000) return 270.65 - 0.0028 * (h - 51_000);
  return Math.max(186.9, 214.65 - 0.002 * (h - 71_000));
}

/**
 * Speed of sound in m/s at altitude (safe floor).
 */
export function speedOfSound(altM: number): number {
  const T = airTemperatureK(altM);
  const a = Math.sqrt(1.4 * 287.05 * T);
  return Number.isFinite(a) && a > 100 ? a : 295;
}

export function speedToMach(speedMS: number, altM: number): number {
  return Math.max(0, speedMS) / speedOfSound(altM);
}

/**
 * Wind velocity (horizontal m/s, positive = blowing east/right) as function of altitude.
 */
export function windSpeedMS(altM: number): number {
  if (altM > 42_000) return 0;
  const low = 6 * Math.sin(Math.min(1, altM / 12_000) * Math.PI * 0.5);
  const jetStream = 18 * Math.exp(-Math.pow((altM - 10_500) / 3_600, 2));
  const fade = Math.max(0, 1 - Math.max(0, altM - 14_000) / 28_000);
  return (low + jetStream) * fade;
}

export function dynamicPressure(speedMS: number, altM: number): number {
  const rho = airDensity(altM);
  return 0.5 * rho * speedMS * speedMS;
}

/**
 * Drag force magnitude: 0.5 * rho * v^2 * Cd * A
 */
export function dragForce(speedMS: number, altM: number, cd: number, areaM2: number): number {
  if (!Number.isFinite(speedMS) || speedMS <= 0) return 0;
  const q = dynamicPressure(speedMS, altM);
  const f = q * Math.max(0, cd) * Math.max(0, areaM2);
  return Number.isFinite(f) ? f : 0;
}
