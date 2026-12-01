/**
 * Egg stock unit conversion engine.
 * All stock quantities are ALWAYS normalized into individual eggs internally.
 * Default: 1 Carton = 12 Trays = 360 Eggs; 1 Tray = 30 Eggs; 1 Dozen = 12 Eggs.
 */

export type EggUnit = "carton" | "tray" | "dozen" | "piece";

export interface UnitConfig {
  trayEggs: number; // default 30
  cartonTrays: number; // default 12
}

export const DEFAULT_UNIT_CONFIG: UnitConfig = {
  trayEggs: 30,
  cartonTrays: 12,
};

export function eggsPerUnit(unit: EggUnit, config: UnitConfig = DEFAULT_UNIT_CONFIG): number {
  const tray = Math.max(1, Math.floor(config.trayEggs || 30));
  const carton = Math.max(1, Math.floor(config.cartonTrays || 12)) * tray;
  switch (unit) {
    case "carton":
      return carton;
    case "tray":
      return tray;
    case "dozen":
      return 12;
    case "piece":
      return 1;
  }
}

export function toIndividualEggs(
  quantity: number,
  unit: EggUnit,
  config: UnitConfig = DEFAULT_UNIT_CONFIG
): number {
  return Math.round(quantity * eggsPerUnit(unit, config));
}

export function combineToEggs(
  parts: { cartons?: number; trays?: number; dozens?: number; pieces?: number },
  config: UnitConfig = DEFAULT_UNIT_CONFIG
): number {
  const c = Math.max(0, Math.floor(parts.cartons || 0));
  const t = Math.max(0, Math.floor(parts.trays || 0));
  const d = Math.max(0, Math.floor(parts.dozens || 0));
  const p = Math.max(0, Math.floor(parts.pieces || 0));
  return (
    c * eggsPerUnit("carton", config) +
    t * eggsPerUnit("tray", config) +
    d * 12 +
    p
  );
}

export interface EggBreakdown {
  totalEggs: number;
  cartons: number;
  trays: number;
  dozens: number;
  pieces: number;
  totalTraysDecimal: number;
  totalCartonsDecimal: number;
  totalDozensDecimal: number;
}

/**
 * Breaks down a total number of individual eggs into Cartons -> Trays -> Dozens -> Pieces
 * plus exact decimal equivalents for quick business reading.
 */
export function breakdownEggs(
  totalEggs: number,
  config: UnitConfig = DEFAULT_UNIT_CONFIG
): EggBreakdown {
  const sign = totalEggs < 0 ? -1 : 1;
  let rem = Math.abs(Math.round(totalEggs));
  const cartonSize = eggsPerUnit("carton", config);
  const traySize = eggsPerUnit("tray", config);

  const cartons = Math.floor(rem / cartonSize);
  rem -= cartons * cartonSize;

  const trays = Math.floor(rem / traySize);
  rem -= trays * traySize;

  const dozens = Math.floor(rem / 12);
  rem -= dozens * 12;

  const pieces = rem;

  return {
    totalEggs: Math.round(totalEggs),
    cartons: sign * cartons,
    trays: sign * trays,
    dozens: sign * dozens,
    pieces: sign * pieces,
    totalCartonsDecimal: Number((totalEggs / cartonSize).toFixed(2)),
    totalTraysDecimal: Number((totalEggs / traySize).toFixed(2)),
    totalDozensDecimal: Number((totalEggs / 12).toFixed(2)),
  };
}

export function formatEggBreakdown(
  totalEggs: number,
  config: UnitConfig = DEFAULT_UNIT_CONFIG
): string {
  if (totalEggs === 0) return "0 Eggs";
  const b = breakdownEggs(totalEggs, config);
  const parts: string[] = [];
  if (b.cartons !== 0) parts.push(`${b.cartons} Ctn`);
  if (b.trays !== 0) parts.push(`${Math.abs(b.trays)} Tray${Math.abs(b.trays) === 1 ? "" : "s"}`);
  if (b.dozens !== 0) parts.push(`${Math.abs(b.dozens)} Dz`);
  if (b.pieces !== 0) parts.push(`${Math.abs(b.pieces)} Egg${Math.abs(b.pieces) === 1 ? "" : "s"}`);
  return parts.join(", ");
}

export function unitLabel(unit: EggUnit, quantity = 2): string {
  const plural = quantity !== 1;
  switch (unit) {
    case "carton":
      return plural ? "Cartons" : "Carton";
    case "tray":
      return plural ? "Trays" : "Tray";
    case "dozen":
      return plural ? "Dozens" : "Dozen";
    case "piece":
      return plural ? "Eggs" : "Egg";
  }
}

/** Derive default rate for any unit given the tray rate */
export function rateFromTrayRate(
  trayRate: number,
  unit: EggUnit,
  config: UnitConfig = DEFAULT_UNIT_CONFIG
): number {
  const perEgg = trayRate / eggsPerUnit("tray", config);
  return Math.round(perEgg * eggsPerUnit(unit, config) * 100) / 100;
}
