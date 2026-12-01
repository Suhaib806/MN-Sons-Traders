/**
 * Pakistan Standard Time (PKT = UTC+5, Asia/Karachi) date/time utilities.
 * Internal DB storage uses YYYY-MM-DD (PKT) for unambiguous sorting/filtering.
 * User-facing display uses DD-MM-YYYY format as required.
 */

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function nowPKTDate(): Date {
  const now = new Date();
  return new Date(now.getTime() + PKT_OFFSET_MS);
}

/** Returns current date in PKT as YYYY-MM-DD */
export function todayPKT(): string {
  const d = nowPKTDate();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Returns current time in PKT as HH:mm:ss */
export function timePKT(): string {
  const d = nowPKTDate();
  const h = String(d.getUTCHours()).padStart(2, "0");
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const s = String(d.getUTCSeconds()).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

/** Returns current timestamp in PKT as YYYY-MM-DD HH:mm:ss */
export function timestampPKT(): string {
  return `${todayPKT()} ${timePKT()}`;
}

/** Formats YYYY-MM-DD (or timestamp) to DD-MM-YYYY */
export function formatDatePKT(isoDate?: string | null): string {
  if (!isoDate) return "-";
  const datePart = isoDate.slice(0, 10);
  const parts = datePart.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

/** Formats YYYY-MM-DD HH:mm:ss to DD-MM-YYYY hh:mm AM/PM */
export function formatDateTimePKT(isoDateTime?: string | null, timeOnly?: string | null): string {
  if (!isoDateTime) return "-";
  const dateStr = formatDatePKT(isoDateTime);
  const t = timeOnly || (isoDateTime.length > 10 ? isoDateTime.slice(11, 19) : "");
  if (!t) return dateStr;
  const [hhStr, mmStr] = t.split(":");
  const hh = Number(hhStr);
  if (Number.isNaN(hh)) return `${dateStr} ${t}`;
  const ampm = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 || 12;
  return `${dateStr} ${String(h12).padStart(2, "0")}:${mmStr || "00"} ${ampm}`;
}

/** Offset a YYYY-MM-DD date string by delta days */
export function addDaysPKT(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/** Compute date range presets in PKT */
export function getDateRangePKT(
  preset: "today" | "yesterday" | "week" | "month" | "custom",
  customStart?: string,
  customEnd?: string
): { start: string; end: string } {
  const today = todayPKT();
  switch (preset) {
    case "today":
      return { start: today, end: today };
    case "yesterday": {
      const yest = addDaysPKT(today, -1);
      return { start: yest, end: yest };
    }
    case "week": {
      const [y, m, d] = today.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const start = addDaysPKT(today, diffToMonday);
      return { start, end: today };
    }
    case "month": {
      const start = `${today.slice(0, 7)}-01`;
      return { start, end: today };
    }
    case "custom":
      return {
        start: customStart || today,
        end: customEnd || today,
      };
  }
}

export function daysBetweenPKT(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = toIso.slice(0, 10).split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t2 - t1) / (24 * 60 * 60 * 1000));
}
