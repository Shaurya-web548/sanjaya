import { NextResponse } from "next/server";
import { readRuns } from "@/lib/store";

/**
 * How far the log has got.
 *
 * Deliberately tiny. The live ticker polls this every few seconds and only
 * needs to know whether anything new has landed; sending the runs themselves
 * would push hundreds of kilobytes down the wire on every poll to answer a
 * question that fits in two integers. When the count moves, the client asks
 * the server to re-render the page, and the real data arrives once through the
 * path that already exists.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const runs = readRuns();
  const last = runs[runs.length - 1];
  return NextResponse.json(
    {
      runCount: runs.length,
      lastEpochMin: last?.epochMin ?? null,
      alertId: last?.alertId ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
