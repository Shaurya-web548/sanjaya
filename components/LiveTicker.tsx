"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Live indicator, and the thing that makes the page advance on its own.
 *
 * The rest of the console is server-rendered, which is the right shape for it:
 * the pipeline runs once and only the numbers cross to the browser. But a
 * monitor that only updates when somebody presses reload does not read as a
 * monitor. This is the one client component in the app, and it does the
 * smallest possible thing — polls a two-integer endpoint, and when the run
 * count moves, asks the server to re-render.
 *
 * `router.refresh()` rather than a full reload, so the page updates in place
 * without losing scroll position. Somebody reading the decision feed while the
 * monitor is running sees new entries arrive above them rather than being
 * thrown back to the top of the document every thirty seconds.
 *
 * When no monitor is running the count never moves, so this costs one small
 * request every few seconds and changes nothing — which is the correct
 * behaviour for a dashboard being read from a committed log.
 */
export function LiveTicker({ initialRunCount, pollMs = 2500 }: { initialRunCount: number; pollMs?: number }) {
  const router = useRouter();
  const [count, setCount] = useState(initialRunCount);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let idleTicks = 0;

    const poll = async () => {
      try {
        const res = await fetch("/api/runs", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { runCount: number };
        if (cancelled) return;

        if (data.runCount !== count) {
          setCount(data.runCount);
          setLive(true);
          idleTicks = 0;
          router.refresh();
        } else {
          // A few quiet polls in a row mean nothing is appending. Stop
          // claiming to be live rather than showing a lit indicator over a
          // static page, which would be worse than showing nothing.
          idleTicks++;
          if (idleTicks > 3) setLive(false);
        }
      } catch {
        // The endpoint is unavailable mid-rebuild in dev. Not worth surfacing.
      }
    };

    const id = setInterval(poll, pollMs);
    void poll();
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [count, pollMs, router]);

  return (
    <div className="flex items-center gap-2">
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{
          background: live ? "var(--color-nominal)" : "var(--color-ink-faint)",
          boxShadow: live ? "0 0 8px var(--color-nominal)" : "none",
        }}
        aria-hidden
      />
      <span className="num text-[11px] tracking-wider text-ink-faint">
        {live ? "MONITOR RUNNING" : "MONITOR IDLE"} · {count} runs
      </span>
    </div>
  );
}
