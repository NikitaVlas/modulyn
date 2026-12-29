/**
 * Время компании (Phase 12, N10). Сервер работает в UTC, а «сегодня» и «8 утра» — понятия компании.
 * Даты без времени передаются строкой ГГГГ-ММ-ДД; в БД — тип DATE (Prisma: Date на полночь UTC).
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}

/** Дата и час по времени компании; переход на летнее время учитывает Intl. */
export function companyNow(timeZone: string, now: Date): { today: string; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(p => [p.type, p.value]));
  return { today: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** ГГГГ-ММ-ДД → значение столбца DATE. null — не дата (в том числе 2027-02-30). */
export function parseDay(value: unknown): Date | null {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isNaN(date.getTime()) || dayString(date) !== value ? null : date;
}

export function dayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = new Date(day + 'T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate() + days);
  return dayString(date);
}
