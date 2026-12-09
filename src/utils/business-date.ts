import { BadRequestException } from '@nestjs/common';
import { And, FindOperator, LessThan, MoreThanOrEqual } from 'typeorm';

/**
 * The business runs on Bangladesh time. Every "which day / month / year is
 * this" decision goes through here, so reports, filters and the cron agree.
 *
 * Bangladesh has a fixed UTC+06:00 offset (no daylight saving), so a calendar
 * day maps to an exact pair of instants.
 */
export const BUSINESS_TZ = 'Asia/Dhaka';
const BUSINESS_UTC_OFFSET = '+06:00';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Bangladesh calendar date (YYYY-MM-DD) of an instant. */
export function businessDateStr(at: Date = new Date()): string {
  const parts = Object.fromEntries(
    dateFormatter.formatToParts(at).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isDateStr(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

function assertDateStr(value: string): void {
  if (!isDateStr(value)) {
    throw new BadRequestException(
      `Invalid date "${value}", expected YYYY-MM-DD`,
    );
  }
}

/**
 * Half-open instant range [start, end) of a Bangladesh calendar day.
 * Half-open avoids the "23:59:59" trick, which drops the last second
 * (timestamps have microsecond precision).
 */
export function dayRange(dateStr: string): { start: Date; end: Date } {
  assertDateStr(dateStr);
  const start = new Date(`${dateStr}T00:00:00.000${BUSINESS_UTC_OFFSET}`);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** Today's business date with its month, year and instant range. */
export function businessDay(at: Date = new Date()) {
  const dateStr = businessDateStr(at);
  const [year, month] = dateStr.split('-').map(Number);
  return { dateStr, year, month, ...dayRange(dateStr) };
}

/** Business date `days` days before the given one. */
export function shiftDateStr(dateStr: string, days: number): string {
  assertDateStr(dateStr);
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * TypeORM `where` operator matching timestamps from the start of `from` to the
 * end of `to` (both inclusive Bangladesh calendar days).
 */
export function betweenBusinessDays(
  from: string,
  to: string,
): FindOperator<Date> {
  const { start } = dayRange(from);
  const { end } = dayRange(to);
  if (start >= end) {
    throw new BadRequestException('start_date must not be after end_date');
  }
  return And(MoreThanOrEqual(start), LessThan(end));
}
