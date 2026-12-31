const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateIso(value: string): boolean {
  const match = DATE_ISO_RE.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Oggi come YYYY-MM-DD nel fuso Europe/Rome, indipendente dal fuso del PC. */
export function todayIsoRome(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDaysIso(dateIso: string, offset: number): string {
  if (!isValidDateIso(dateIso)) return todayIsoRome();
  const match = DATE_ISO_RE.exec(dateIso.trim())!;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offset, 12)
  );
  return date.toISOString().slice(0, 10);
}

export function dateIsoFromOffset(offset: number, now = new Date()): string {
  return addDaysIso(todayIsoRome(now), offset);
}

export function dayOffsetFromDateIso(dateIso: string, now = new Date()): number {
  if (!isValidDateIso(dateIso)) return 0;
  const target = Date.parse(`${dateIso.trim()}T12:00:00.000Z`);
  const today = Date.parse(`${todayIsoRome(now)}T12:00:00.000Z`);
  return Math.round((target - today) / 86_400_000);
}

/** Etichetta italiana breve, es. "Gio 31 dic 2026". */
export function italianDateLabel(dateIso: string): string {
  if (!isValidDateIso(dateIso)) return "";
  const match = DATE_ISO_RE.exec(dateIso.trim())!;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  const label = new Intl.DateTimeFormat("it-IT", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
