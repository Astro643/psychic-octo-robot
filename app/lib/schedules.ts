// Scheduled Cowork runs. A prompt like "every day at 9am: post the standup" is parsed
// deterministically (the model is never asked) into a cadence + the remaining task text.
// next_run_at is stored as an absolute timestamptz so the sweep is a plain range scan;
// it is recomputed in the schedule's own timezone after every fire.

export type ScheduleKind = "daily" | "weekly";

export interface ScheduleSpec {
  kind: ScheduleKind;
  // "HH:MM" 24h, in the schedule's timezone.
  runAt: string;
  // 0=Sunday..6=Saturday, only for weekly.
  weekday?: number;
}

export interface ParsedSchedule {
  prompt: string;
  spec: ScheduleSpec;
}

const DAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const DAY_NAMES = Object.keys(DAYS).join("|");

// "at 9am", "at 17:30", "at 5 pm" — captured so it can be cut out of the task text.
const AT_TIME = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|am|pm)?\b/i;

function parseClock(text: string): string | null {
  const m = text.match(AT_TIME);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3]?.toLowerCase().replace(/\./g, "");
  if (minute > 59) return null;
  if (meridiem === "pm" || meridiem === "p.m") {
    if (hour < 1 || hour > 12) return null;
    hour = hour === 12 ? 12 : hour + 12;
  } else if (meridiem === "am" || meridiem === "a.m") {
    if (hour < 1 || hour > 12) return null;
    hour = hour === 12 ? 0 : hour;
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// Default fire time when the person names a cadence but no clock time.
const DEFAULT_TIME: Record<string, string> = {
  morning: "09:00",
  afternoon: "14:00",
  evening: "18:00",
  night: "21:00",
};

// Finds a leading or trailing cadence clause ("every day at 9am", "weekly on fridays",
// "daily:") and returns the spec plus the prompt with that clause removed. Conservative:
// anything ambiguous returns null so the request falls through to the normal plan path.
export function parseSchedule(text: string): ParsedSchedule | null {
  const t = text.trim();
  if (t.length < 12 || t.endsWith("?")) return null;

  let spec: ScheduleSpec | null = null;
  let rest = t;

  const weekly = t.match(new RegExp(`\\b(?:every|each)\\s+(${DAY_NAMES})s?\\b`, "i"))
    ?? t.match(new RegExp(`\\bweekly\\s+(?:on\\s+)?(?:every\\s+)?(${DAY_NAMES})s?\\b`, "i"));
  const daily = t.match(/\b(every\s+day|each\s+day|daily|every\s+morning|every\s+afternoon|every\s+evening|every\s+night)\b/i);

  if (weekly) {
    spec = { kind: "weekly", runAt: "09:00", weekday: DAYS[weekly[1].toLowerCase()] };
    rest = rest.replace(weekly[0], " ");
  } else if (daily) {
    const word = daily[1].toLowerCase();
    spec = { kind: "daily", runAt: DEFAULT_TIME[word.split(/\s+/)[1] ?? ""] ?? "09:00" };
    rest = rest.replace(daily[0], " ");
  } else {
    return null;
  }

  // An explicit "at <time>" anywhere in the original text wins over the default.
  const clock = parseClock(t);
  if (clock) {
    spec.runAt = clock;
    rest = rest.replace(AT_TIME, " ");
  }

  // Tidy the seam where the clause was cut out: dangling separators and doubled spaces.
  const prompt = rest
    .replace(/^[\s:,;\-–—]+|[\s:,;\-–—]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (prompt.length < 8) return null;
  return { prompt, spec };
}

// ---- Timezone math (no dependency: two-pass offset correction via Intl) -----------------------

const partsFormat = (tz: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

function wallParts(date: Date, tz: string) {
  const out: Record<string, number> = {};
  for (const p of partsFormat(tz).formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  // hour "24" appears at midnight in some ICU builds.
  if (out.hour === 24) out.hour = 0;
  return out;
}

// How far the tz's wall clock sits ahead of UTC at this instant (ms).
function tzOffsetMs(date: Date, tz: string): number {
  const p = wallParts(date, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - date.getTime();
}

// A wall-clock time ("09:00 on 2026-03-10") in `tz` → the matching UTC instant.
function wallToUtc(year: number, month: number, day: number, runAt: string, tz: string): Date {
  const [hh, mm] = runAt.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hh, mm);
  // Two passes settle the offset even across a DST transition.
  let utc = wall - tzOffsetMs(new Date(wall), tz);
  utc = wall - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
}

// Next instant the schedule should fire, strictly after `from`.
export function nextRunAt(spec: ScheduleSpec, tz: string, from = new Date()): Date {
  const p = wallParts(from, tz);
  let year = p.year;
  let month = p.month;
  let day = p.day;

  if (spec.kind === "weekly" && spec.weekday !== undefined) {
    // Walk forward (at most 7 days) to the next matching weekday in this timezone.
    for (let i = 0; i < 8; i++) {
      const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      if (dow === spec.weekday) {
        const cand = wallToUtc(year, month, day, spec.runAt, tz);
        if (cand.getTime() > from.getTime()) return cand;
      }
      const next = new Date(Date.UTC(year, month - 1, day + 1));
      year = next.getUTCFullYear();
      month = next.getUTCMonth() + 1;
      day = next.getUTCDate();
    }
    // Unreachable, but keeps the return type honest.
    return wallToUtc(year, month, day, spec.runAt, tz);
  }

  let cand = wallToUtc(year, month, day, spec.runAt, tz);
  if (cand.getTime() <= from.getTime()) {
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    cand = wallToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), spec.runAt, tz);
  }
  return cand;
}

const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function describeSchedule(spec: ScheduleSpec): string {
  const day = spec.kind === "weekly" && spec.weekday !== undefined ? DAY_LABELS[spec.weekday] : null;
  return `${spec.kind === "weekly" ? `Every ${day}` : "Every day"} at ${spec.runAt}`;
}
