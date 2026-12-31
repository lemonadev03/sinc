/** Times as the visitor reads them. The visitor's time zone comes from `getTimeZone` in lib/time-zone.ts. */

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function format(date: Date, timeZone: string, options: Intl.DateTimeFormatOptions): string {
  // Newer runtimes put a narrow space before AM and PM, older ones a plain space.
  return new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date).replace(/\u202f/g, " ");
}

/** Whole calendar days between two moments, in the visitor's time zone. */
function daysBetween(from: Date, to: Date, timeZone: string): number {
  const day = (date: Date) => {
    const [month, dayOfMonth, year] = format(date, timeZone, { year: "numeric", month: "numeric", day: "numeric" }).split("/");
    return Date.UTC(Number(year), Number(month) - 1, Number(dayOfMonth));
  };
  return Math.round((day(to) - day(from)) / DAY_MS);
}

/** "Mar 3, 2027" */
export function formatDate(date: Date, timeZone: string): string {
  return format(date, timeZone, { month: "short", day: "numeric", year: "numeric" });
}

function clock(date: Date, timeZone: string): string {
  return format(date, timeZone, { hour: "numeric", minute: "2-digit" });
}

/** "Just now", "4 minutes ago", "3 hours ago", "Yesterday", "Wednesday", "Dec 12, 2026" */
export function formatRelative(date: Date, now: Date, timeZone: string): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / MINUTE_MS);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = daysBetween(date, now, timeZone);
  if (days <= 1) return "Yesterday";
  if (days < 7) return format(date, timeZone, { weekday: "long" });
  return formatDate(date, timeZone);
}

/** "Today, 9:37 AM", "Yesterday, 9:37 AM", "Dec 12, 9:37 AM" */
export function formatDayTime(date: Date, now: Date, timeZone: string): string {
  const days = daysBetween(date, now, timeZone);
  const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : format(date, timeZone, { month: "short", day: "numeric" });
  return `${day}, ${clock(date, timeZone)}`;
}

/** For a moment ahead, at the end of a sentence: "at 3:40 PM", "tomorrow at 3:40 PM", "on Jan 3 at 3:40 PM" */
export function formatUpcoming(date: Date, now: Date, timeZone: string): string {
  const days = daysBetween(now, date, timeZone);
  const time = clock(date, timeZone);
  if (days <= 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${format(date, timeZone, { month: "short", day: "numeric" })} at ${time}`;
}
