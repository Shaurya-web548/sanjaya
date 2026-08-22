/**
 * The run log — what the system knew, and when it knew it.
 *
 * Everything else in Sanjaya can be recomputed from the committed elements.
 * This cannot: it is the record of which assessments were actually made, in
 * what order, and what each one saw. That record is what turns a calculator
 * into a monitor. Without it there is no way to say "this is new since your
 * last look", no way to draw how a probability moved, and no way to know
 * whether a burn that was suggested was ever acted on.
 *
 * ---------------------------------------------------------------------------
 * Why a JSON Lines file and not SQLite
 *
 * SQLite is the better database and this is not a database problem. What is
 * needed is an append-only sequence of immutable records, read whole, never
 * updated in place and never queried across joins. JSON Lines gives exactly
 * that with no native module to compile — and a native build failing on a
 * Windows machine an hour before a demo is a real risk with nothing to show
 * for it. The file is also human-readable and diffable, so the history can be
 * inspected with a text editor and reviewed in a pull request, which for a
 * record whose whole job is auditability is worth more than query planning.
 *
 * The trade is real and worth stating: reads load the whole file. At a few
 * hundred runs of a few dozen conjunctions that is well under a megabyte, and
 * if this ever needed to run for months the answer would be to roll the file
 * by day, not to move to a database.
 *
 * ---------------------------------------------------------------------------
 * Determinism
 *
 * Because every run is a pure function of its epoch, the entire log can be
 * rebuilt exactly by replaying the same epochs — `npm run replay`. The
 * committed log is therefore not opaque generated data that has to be trusted;
 * it is a cache of something reproducible, and any reader can verify it by
 * regenerating it and diffing.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RunConjunction } from "./runner.ts";
import type { ConjunctionState, StateTransition } from "./lifecycle.ts";
import type { ManeuverRecord } from "./maneuver-status.ts";

/** Where the log lives, relative to the project root. */
export const RUN_LOG_PATH = join(process.cwd(), "var", "runs.jsonl");

/** One conjunction as recorded in one run, with its lifecycle state resolved. */
export interface LoggedConjunction extends RunConjunction {
  state: ConjunctionState;
  /** Probability at the previous run that saw this conjunction, if any. */
  previousPc: number | null;
  /** Runs this conjunction has appeared in, including this one. */
  seenCount: number;
}

/** One complete assessment, as written to the log. */
export interface RunRecord {
  /** Monotonic, zero-padded so lexical order is chronological order. */
  runId: string;
  epochMin: number;
  epochIso: string;
  lookaheadMin: number;
  conjunctions: LoggedConjunction[];
  transitions: StateTransition[];
  maneuvers: ManeuverRecord[];
  alertId: string | null;
  counts: { critical: number; warning: number; advisory: number; cleared: number };
  scoreMs: number;
}

function ensureDir(path: string): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

/** Append one run. The only write path — records are never edited in place. */
export function appendRun(record: RunRecord, path: string = RUN_LOG_PATH): void {
  ensureDir(path);
  appendFileSync(path, JSON.stringify(record) + "\n", "utf8");
}

/**
 * Every run, oldest first.
 *
 * A truncated final line is dropped rather than thrown on. The loop appends
 * whole lines, but a run killed mid-write would otherwise poison every read
 * afterwards, and losing the last assessment is a far better failure than
 * losing the ability to read any of them.
 */
export function readRuns(path: string = RUN_LOG_PATH): RunRecord[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const out: RunRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as RunRecord);
    } catch {
      // Truncated tail. Everything before it is still good.
    }
  }
  return out;
}

/** The most recent run, or null if the log is empty. */
export function lastRun(path: string = RUN_LOG_PATH): RunRecord | null {
  const all = readRuns(path);
  return all.length ? all[all.length - 1] : null;
}

/** The most recent `n` runs, oldest first. */
export function recentRuns(n: number, path: string = RUN_LOG_PATH): RunRecord[] {
  const all = readRuns(path);
  return all.slice(Math.max(0, all.length - n));
}

/**
 * Replace the whole log atomically.
 *
 * Used only by the replay command, which regenerates history from scratch.
 * Written to a sibling temp file and renamed, so a reader either sees the old
 * log or the new one and never a half-written file.
 */
export function replaceLog(records: RunRecord[], path: string = RUN_LOG_PATH): void {
  ensureDir(path);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  renameSync(tmp, path);
}

/** Next run id, given how many runs already exist. */
export function nextRunId(count: number): string {
  return `run-${String(count).padStart(4, "0")}`;
}
