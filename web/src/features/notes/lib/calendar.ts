import * as jalaali from 'jalaali-js';
import type { CalendarKind, DateFormatKind, Locale } from '@/features/notes/lib/types';

const DAY_MS = 86_400_000;

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function toDateString(gy: number, gm: number, gd: number): string {
  return `${gy}-${pad2(gm)}-${pad2(gd)}`;
}

export function localToday(): { gy: number; gm: number; gd: number; date: string } {
  const now = new Date();
  const gy = now.getFullYear();
  const gm = now.getMonth() + 1;
  const gd = now.getDate();
  return { gy, gm, gd, date: toDateString(gy, gm, gd) };
}

export function gregorianToJalali(gy: number, gm: number, gd: number) {
  return jalaali.toJalaali(gy, gm, gd);
}

export function jalaliToGregorian(jy: number, jm: number, jd: number) {
  return jalaali.toGregorian(jy, jm, jd);
}

export function isValidGregorianDate(y: number, m: number, d: number): boolean {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export interface CalendarView {
  calendar: CalendarKind;
  year: number;
  month: number;
}

export interface CalendarCell {
  /** Gregorian date (standard storage form). */
  date: string;
  /** Day number in the active calendar. */
  day: number;
  inMonth: boolean;
  isToday: boolean;
}

export interface CalendarMonthData {
  cells: CalendarCell[];
  monthStart: string;
  monthEnd: string;
  label: string;
  weekdayLabels: string[];
  year: number;
  month: number;
  calendar: CalendarKind;
}

/** View containing today in the given calendar. */
export function todayView(calendar: CalendarKind): CalendarView {
  const { gy, gm, gd } = localToday();
  if (calendar === 'jalali') {
    const { jy, jm } = gregorianToJalali(gy, gm, gd);
    return { calendar, year: jy, month: jm };
  }
  return { calendar, year: gy, month: gm };
}

/** Converts the current view to the other calendar system (mid-month anchor). */
export function switchCalendarView(view: CalendarView, target: CalendarKind): CalendarView {
  if (view.calendar === target) return view;
  const anchorDay = 15;
  if (target === 'gregorian') {
    const { gy, gm } = jalaliToGregorian(view.year, view.month, anchorDay);
    return { calendar: 'gregorian', year: gy, month: gm };
  }
  const { jy, jm } = gregorianToJalali(view.year, view.month, anchorDay);
  return { calendar: 'jalali', year: jy, month: jm };
}

/** Moves a calendar view by a number of months (in its own calendar). */
export function shiftCalendarView(view: CalendarView, delta: number): CalendarView {
  let monthIndex = view.year * 12 + (view.month - 1) + delta;
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12 + 12) % 12 + 1;
  if (view.calendar === 'jalali') {
    // Guard against out-of-range years.
    if (year < 1) return view;
    return { calendar: 'jalali', year, month };
  }
  return { calendar: 'gregorian', year, month };
}

function weekdayOfDate(date: Date): number {
  return date.getUTCDay(); // 0 = Sunday … 6 = Saturday
}

function weekdayLabels(locale: Locale, startDay: number): string[] {
  const formatter = new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
  // 2024-01-07 is a Sunday (weekday 0).
  const sunday = Date.UTC(2024, 0, 7);
  const labels: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const weekday = (startDay + i) % 7;
    labels.push(formatter.format(new Date(sunday + weekday * DAY_MS)));
  }
  return labels;
}

export function buildCalendarMonth(view: CalendarView, locale: Locale): CalendarMonthData {
  const today = localToday().date;
  let monthStartUtc: number;
  let monthEndUtc: number;
  let firstDayWeekday: number;
  let totalDays: number;
  let startDay: number;

  if (view.calendar === 'jalali') {
    const length = jalaali.jalaaliMonthLength(view.year, view.month);
    const first = jalaliToGregorian(view.year, view.month, 1);
    const last = jalaliToGregorian(view.year, view.month, length);
    monthStartUtc = Date.UTC(first.gy, first.gm - 1, first.gd);
    monthEndUtc = Date.UTC(last.gy, last.gm - 1, last.gd);
    totalDays = length;
    firstDayWeekday = weekdayOfDate(new Date(monthStartUtc));
    startDay = 6; // Saturday
  } else {
    monthStartUtc = Date.UTC(view.year, view.month - 1, 1);
    monthEndUtc = Date.UTC(view.year, view.month, 0);
    totalDays = Math.round((monthEndUtc - monthStartUtc) / DAY_MS) + 1;
    firstDayWeekday = weekdayOfDate(new Date(monthStartUtc));
    startDay = 0; // Sunday
  }

  const offset = (firstDayWeekday - startDay + 7) % 7;
  const cellCount = Math.ceil((offset + totalDays) / 7) * 7;
  const todayParts = today.split('-').map(Number);
  const todayUtc = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2]);

  const cells: CalendarCell[] = [];
  for (let index = 0; index < cellCount; index += 1) {
    const utc = monthStartUtc + (index - offset) * DAY_MS;
    const date = new Date(utc);
    const gy = date.getUTCFullYear();
    const gm = date.getUTCMonth() + 1;
    const gd = date.getUTCDate();
    const inMonth = index >= offset && index < offset + totalDays;
    let day = gd;
    if (view.calendar === 'jalali') {
      day = jalaali.toJalaali(gy, gm, gd).jd;
    }
    cells.push({
      date: toDateString(gy, gm, gd),
      day,
      inMonth,
      isToday: utc === todayUtc,
    });
  }

  // Label: use the middle of the viewed month converted to Gregorian, displayed in the same calendar.
  let labelGy: number;
  let labelGm: number;
  if (view.calendar === 'jalali') {
    const mid = jalaliToGregorian(view.year, view.month, Math.min(15, totalDays));
    labelGy = mid.gy;
    labelGm = mid.gm;
  } else {
    labelGy = view.year;
    labelGm = view.month;
  }
  const label = new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', {
    calendar: view.calendar === 'jalali' ? 'persian' : 'gregory',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(labelGy, labelGm - 1, 15)));

  return {
    cells,
    monthStart: toDateString(
      new Date(monthStartUtc).getUTCFullYear(),
      new Date(monthStartUtc).getUTCMonth() + 1,
      new Date(monthStartUtc).getUTCDate(),
    ),
    monthEnd: toDateString(
      new Date(monthEndUtc).getUTCFullYear(),
      new Date(monthEndUtc).getUTCMonth() + 1,
      new Date(monthEndUtc).getUTCDate(),
    ),
    label,
    weekdayLabels: weekdayLabels(locale, startDay),
    year: view.year,
    month: view.month,
    calendar: view.calendar,
  };
}

/* -------------------------------------------------------------------------- */
/*                          Date/time display helpers                         */
/* -------------------------------------------------------------------------- */

let activeDateFormat: DateFormatKind = 'medium';

/** Sets the user-configured date display style used by the formatting helpers below. */
export function setDateFormat(kind: DateFormatKind): void {
  activeDateFormat = kind === 'short' || kind === 'long' ? kind : 'medium';
}

export function getDateFormat(): DateFormatKind {
  return activeDateFormat;
}

function intlLocale(locale: Locale): string {
  return locale === 'fa' ? 'fa-IR' : 'en-US';
}

function intlCalendar(calendar: CalendarKind): string {
  return calendar === 'jalali' ? 'persian' : 'gregory';
}

export function formatDateTime(iso: string, locale: Locale, calendar: CalendarKind): string {
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      calendar: intlCalendar(calendar),
      dateStyle: activeDateFormat,
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatDateOnly(iso: string, locale: Locale, calendar: CalendarKind): string {
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      calendar: intlCalendar(calendar),
      dateStyle: activeDateFormat,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatDailyDateString(date: string, locale: Locale, calendar: CalendarKind): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!isValidGregorianDate(y, m, d)) return date;
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      calendar: intlCalendar(calendar),
      dateStyle: activeDateFormat,
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, d, 12)));
  } catch {
    return date;
  }
}

/** Formats a stored date property (YYYY-MM-DD) according to locale/calendar settings. */
export function formatStoredDate(date: string, locale: Locale, calendar: CalendarKind): string {
  return formatDailyDateString(date, locale, calendar);
}
