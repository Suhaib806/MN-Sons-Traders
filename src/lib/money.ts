/**
 * Decimal-safe financial calculation utilities for PKR (Pakistani Rupees).
 * Performs arithmetic in integer paisa (1 PKR = 100 paisa) to eliminate IEEE-754 float drift.
 */

export function toPaisa(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromPaisa(paisa: number): number {
  return Math.round(paisa) / 100;
}

export function roundMoney(amount: number): number {
  return fromPaisa(toPaisa(amount));
}

export function roundRate(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 10000) / 10000;
}

export function addMoney(...values: number[]): number {
  const sumPaisa = values.reduce((acc, v) => acc + toPaisa(v), 0);
  return fromPaisa(sumPaisa);
}

export function subMoney(a: number, b: number): number {
  return fromPaisa(toPaisa(a) - toPaisa(b));
}

export function mulMoney(amount: number, multiplier: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(multiplier)) return 0;
  return fromPaisa(Math.round(amount * multiplier * 100));
}

export function divMoney(amount: number, divisor: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(divisor) || divisor === 0) return 0;
  return roundMoney(amount / divisor);
}

export function formatPKR(amount: number, options?: { showDecimals?: boolean; currencyPrefix?: string }): string {
  const safe = Number.isFinite(amount) ? roundMoney(amount) : 0;
  const prefix = options?.currencyPrefix ?? "Rs.";
  const hasFraction = Math.abs(safe % 1) > 0.001;
  const showDecimals = options?.showDecimals ?? hasFraction;

  const formatted = new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(Math.abs(safe));

  const sign = safe < 0 ? "-" : "";
  return `${sign}${prefix} ${formatted}`;
}

export function formatNumber(value: number, maxDecimals = 0): string {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}
