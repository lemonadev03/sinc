"use client";

import { useEffect, useState } from "react";
import { formatRelative } from "@/lib/time";

/** "4 minutes ago", kept current while the page is open. `now` is the server's time, so the first text never changes. */
export function RelativeTime({ date, now, timeZone }: { date: Date; now: Date; timeZone: string }) {
  const [current, setCurrent] = useState(now);
  useEffect(() => {
    setCurrent(now);
    const timer = setInterval(() => setCurrent(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [now]);
  return <time dateTime={date.toISOString()}>{formatRelative(date, current, timeZone)}</time>;
}
