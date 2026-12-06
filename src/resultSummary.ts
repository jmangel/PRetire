// A short summary of a scenario's last run, saved with the scenario so the
// library (and later the compare grid) can show results without re-running.

import { MonteCarloResponse, RESULTS_VERSION, SimulationMode, parseConfidence, simulationStartYear } from './calculators/MonteCarlo';
import { moneyLasts } from './calculators/PlanInputs';
import { readyLineAt, readyOutcomes, summarizeReadyYears } from './calculators/ReadyLine';
import { SavedSettings, migrateSettings, withMilestoneDates } from './calculators/Settings';

export type ResultSummary = {
  /**
   * The scenario's retirement setting: when ready, or on a fixed date. A plan
   * that's already retired is summarized as when ready with alreadyRetired,
   * like a plan with no work income.
   */
  mode: SimulationMode;
  /** Share of futures (0 to 1) where the money lasts. */
  successRate: number;
  /**
   * When ready: the median future's ready year. Missing means the median
   * future is never ready before the end year, unless alreadyRetired.
   */
  medianReadyYear?: number;
  /**
   * When ready: true when there's no retirement year to find, because the
   * plan is set to "Already retired", or there's no work income or it has
   * already ended. (With no years left to simulate, it's unset: never ready.)
   */
  alreadyRetired?: boolean;
  /** On a fixed date: that date's year. */
  plannedRetirementYear?: number;
  /** The desired success rate (a percentage) the summary used. */
  confidence: number;
  /** The settings and calculation the run used; see settingsFingerprint. */
  fingerprint: string;
  /**
   * The run's first simulated year, so an out-of-date summary can say when
   * it ran. Missing on summaries saved before this was kept.
   */
  startYear?: number;
};

/** JSON with object keys sorted at every level, so key order never matters. */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

const utf8Bytes = (text: string): number[] => {
  const bytes: number[] = [];
  for (const char of Array.from(text)) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return bytes;
};

/**
 * 64-bit FNV-1a of the text's UTF-8 bytes, in hex. It only has to tell
 * settings apart, not be secure. Computed in 16-bit pieces, since numbers
 * here are doubles.
 */
export const fnv1a64 = (text: string): string => {
  // The offset basis 0xcbf29ce484222325, lowest 16 bits first.
  let h0 = 0x2325, h1 = 0x8422, h2 = 0x9ce4, h3 = 0xcbf2;
  utf8Bytes(text).forEach((byte) => {
    h0 ^= byte;
    // Multiply by the prime 0x100000001b3, which is 2^40 + 0x1b3.
    const t0 = h0 * 0x1b3;
    let t1 = h1 * 0x1b3;
    let t2 = h2 * 0x1b3 + (h0 << 8);
    let t3 = h3 * 0x1b3 + (h1 << 8);
    t1 += t0 >>> 16;
    t2 += t1 >>> 16;
    t3 += t2 >>> 16;
    h0 = t0 & 0xffff;
    h1 = t1 & 0xffff;
    h2 = t2 & 0xffff;
    h3 = t3 & 0xffff;
  });
  return [h3, h2, h1, h0].map((word) => word.toString(16).padStart(4, '0')).join('');
};

/**
 * Identifies a plan's settings and the calculation that runs them: the
 * calculation's version, the first simulated year (results change when it
 * does, every January), and a hash of the settings. Files from before a
 * format change are brought up to date first, so they match a new file with
 * the same plan.
 */
export const settingsFingerprint = (settings: SavedSettings, startYear = simulationStartYear()): string =>
  `${RESULTS_VERSION}:${startYear}:${fnv1a64(canonicalJson(withMilestoneDates(settings)))}`;

/** The calculation version and first simulated year a fingerprint was made with. */
export const parseFingerprint = (fingerprint: string): { version: number; startYear: number } => {
  const [version, startYear] = fingerprint.split(':');
  return { version: Number(version), startYear: Number(startYear) };
};

/** Whether a summary still describes these settings, run by today's calculation in this year. */
export const isSummaryCurrent = (summary: ResultSummary, settings: SavedSettings, startYear = simulationStartYear()) =>
  summary.fingerprint === settingsFingerprint(settings, startYear);

/**
 * Whether a run of `ran` gives the results `settings` would. Only the desired
 * success rate may differ: the page replays the same futures at any rate.
 */
export const sameRun = (ran: SavedSettings, settings: SavedSettings) => {
  const withoutRate = (s: SavedSettings) => {
    const migrated = withMilestoneDates(s);
    return { ...migrated, retirement: { ...migrated.retirement, confidence: '' } };
  };
  return canonicalJson(withoutRate(ran)) === canonicalJson(withoutRate(settings));
};

/**
 * The summary of a run for these settings, at their own desired success rate,
 * as the results card shows it.
 */
export const summarizeRun = (response: MonteCarloResponse, settings: SavedSettings): ResultSummary => {
  // The year the run started in, not now: a run can finish after New Year.
  const fingerprint = settingsFingerprint(settings, response.startYear);
  // Read as the run reads it.
  const confidence = parseConfidence(migrateSettings(settings).retirement.confidence);
  const stamp = { confidence, fingerprint, startYear: response.startYear };
  if (response.mode === 'ready' && response.readyLine) {
    const ready = summarizeReadyYears(
      readyOutcomes(response.readyLine, readyLineAt(response.readyLine, confidence / 100))
    );
    return {
      mode: 'ready',
      successRate: ready.successRate,
      ...(ready.median !== undefined ? { medianReadyYear: ready.median } : {}),
      ...stamp,
    };
  }
  const successes = response.results.filter(moneyLasts).length;
  const successRate = response.results.length === 0 ? 0 : successes / response.results.length;
  // Runs as a fixed date before the plan starts, but has no retirement year.
  if (migrateSettings(settings).retirement.mode === 'retired') {
    return { mode: 'ready', successRate, alreadyRetired: true, ...stamp };
  }
  if (response.mode === 'ready') {
    // No ready line with years left to retire in means there's no work
    // income left. With none left (the end year is next year at the
    // latest), no future is ready before the end year.
    const yearsLeft = response.endYear > response.startYear;
    return { mode: 'ready', successRate, ...(yearsLeft ? { alreadyRetired: true } : {}), ...stamp };
  }
  const date = migrateSettings(settings).retirement.date;
  const year = date ? new Date(date).getUTCFullYear() : NaN;
  return {
    mode: 'date',
    successRate,
    ...(Number.isFinite(year) ? { plannedRetirementYear: year } : {}),
    ...stamp,
  };
};

/** A summary as stored, or undefined if `value` isn't a usable one. */
export const cleanSummary = (value: unknown): ResultSummary | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const isYear = (year: unknown) => year === undefined || (typeof year === 'number' && Number.isInteger(year));
  if (
    (v.mode !== 'ready' && v.mode !== 'date') ||
    typeof v.successRate !== 'number' || !(v.successRate >= 0 && v.successRate <= 1) ||
    typeof v.confidence !== 'number' ||
    typeof v.fingerprint !== 'string' ||
    !isYear(v.medianReadyYear) || !isYear(v.plannedRetirementYear) || !isYear(v.startYear) ||
    (v.alreadyRetired !== undefined && v.alreadyRetired !== true)
  ) {
    return undefined;
  }
  return {
    mode: v.mode,
    successRate: v.successRate,
    ...(v.medianReadyYear !== undefined ? { medianReadyYear: v.medianReadyYear as number } : {}),
    ...(v.alreadyRetired ? { alreadyRetired: true } : {}),
    ...(v.plannedRetirementYear !== undefined ? { plannedRetirementYear: v.plannedRetirementYear as number } : {}),
    confidence: v.confidence,
    fingerprint: v.fingerprint,
    ...(v.startYear !== undefined ? { startYear: v.startYear as number } : {}),
  };
};

/**
 * A success rate (0 to 1) as a whole-number percentage. It never rounds to
 * 100% while some futures failed, or to 0% while some succeeded.
 */
export const wholePercent = (rate: number) => {
  const rounded = Math.round(rate * 100);
  if (rounded === 100 && rate < 1) return 99;
  if (rounded === 0 && rate > 0) return 1;
  return rounded;
};

/** e.g. "89% · ready 2040", "89% · never ready", "89% · retire 2045". */
export const describeSummary = (summary: ResultSummary): string => {
  const rate = `${wholePercent(summary.successRate)}%`;
  if (summary.mode === 'date') {
    return summary.plannedRetirementYear !== undefined ? `${rate} · retire ${summary.plannedRetirementYear}` : rate;
  }
  if (summary.alreadyRetired) return `${rate} · already retired`;
  return summary.medianReadyYear !== undefined ? `${rate} · ready ${summary.medianReadyYear}` : `${rate} · never ready`;
};

/** e.g. "89% · 2040", "89% · never", "89% · retired", "89% · retire 2045": short, for a grid cell. */
export const describeSummaryShort = (summary: ResultSummary): string => {
  const rate = `${wholePercent(summary.successRate)}%`;
  if (summary.mode === 'date') {
    return summary.plannedRetirementYear !== undefined ? `${rate} · retire ${summary.plannedRetirementYear}` : rate;
  }
  if (summary.alreadyRetired) return `${rate} · retired`;
  return summary.medianReadyYear !== undefined ? `${rate} · ${summary.medianReadyYear}` : `${rate} · never`;
};

/** Why a summary is out of date, in a few words, and what to do about it. */
export type OutOfDate = { label: string; hint: string };

/**
 * Why a summary no longer matches its scenario, or undefined if it does.
 * Each January every summary goes out of date, since the simulation starts a
 * year later: those say when they ran, and that the starting balance likely
 * needs updating too.
 */
export const outOfDate = (
  summary: ResultSummary,
  settings: SavedSettings,
  startYear = simulationStartYear()
): OutOfDate | undefined => {
  if (isSummaryCurrent(summary, settings, startYear)) return undefined;
  // Summaries saved before startYear was kept have only the fingerprint to
  // say which year they ran for.
  const ran = parseFingerprint(summary.fingerprint);
  if (ran.version !== RESULTS_VERSION) {
    return { label: 'out of date', hint: 'The calculation changed since this ran. Run it again.' };
  }
  const ranFor = summary.startYear ?? ran.startYear;
  if (ranFor < startYear) {
    // The simulation starts the year after the run, so it ran the year before.
    return { label: `From ${ranFor - 1}`, hint: 'Update the starting balance, then run it again.' };
  }
  return { label: 'out of date', hint: 'Run it again for current results.' };
};
