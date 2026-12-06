import fs from 'fs';
import path from 'path';
import { MonteCarloResponse, RESULTS_VERSION, parsePlanInputs, simulatePlan } from './MonteCarlo';
import { SavedSettings, migrateSettings } from './Settings';
import { formDataFor } from './golden/formDataFor';
import { forcedCause, readyLineAt, readyOutcomes, summarizeReadyYears } from './ReadyLine';
import { MonteCarloResult } from './PlanInputs';
import { fnv1a64 } from '../resultSummary';

/*
 * Golden tests: whole saved plans, run the way the app runs them, with the
 * results pinned. They catch any change to results, which the unit tests,
 * built around small hand-checked cases, can miss.
 *
 * Each file in golden/scenarios is a settings file as the form exports it
 * (older ones as earlier versions exported them, which also tests their
 * migration). It's migrated, read the way the form submits it (see
 * golden/formDataFor), and simulated with seeded random numbers on a
 * fixed date, so results are the same on every run. golden/expected holds the
 * results.
 *
 * A change that is meant to change results regenerates them:
 *
 *   UPDATE_GOLDEN=1 CI=true npm test -- Golden
 *
 * and the diff in golden/expected is the change to review. Saved scenarios
 * keep a summary of their last run, marked with RESULTS_VERSION, so a change
 * to these results must also bump RESULTS_VERSION (in MonteCarlo.tsx), or
 * old summaries would still show as current. golden/results-version.json
 * records which version the expected results belong to, and the update
 * refuses to change or drop a result without a bump. New results (a new key,
 * or a new scenario) need no bump: no saved summary was made from them.
 */

const GOLDEN_DIR = path.join(__dirname, 'golden');
const SCENARIOS_DIR = path.join(GOLDEN_DIR, 'scenarios');
const EXPECTED_DIR = path.join(GOLDEN_DIR, 'expected');
const UPDATE = process.env.UPDATE_GOLDEN === '1';
const VERSION_PATH = path.join(GOLDEN_DIR, 'results-version.json');
const recordedVersion = () =>
  fs.existsSync(VERSION_PATH) ? JSON.parse(fs.readFileSync(VERSION_PATH, 'utf8')) : undefined;

// The simulation starts the year after today, so this fixes it at 2027.
const TODAY = new Date('2026-06-15T12:00:00Z');
const SEED = 20260615;
// The ready line at these confidences, and at the plan's own.
const CONFIDENCES = [50, 75, 99];
const SAMPLE_EVERY_YEARS = 5;
// Fewer than the app runs, to keep these quick. The results are seeded, so
// they still pin the simulation exactly.
const FUTURES = 2000;
const SEQUENCES = 1000;

/** mulberry32: a small seeded generator with values in [0, 1). */
const seededRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const cents = (value: number) => Math.round(value * 100) / 100;

/** Every few years from the first, and always the last. */
const sampledIndexes = (length: number) =>
  Array.from({ length }, (_, index) => index).filter(
    (index) => index % SAMPLE_EVERY_YEARS === 0 || index === length - 1
  );

const percentile = (sorted: number[], p: number) => sorted[Math.floor(p * (sorted.length - 1))];

const summarizeFutures = (results: MonteCarloResult[]) => {
  const years = results[0]?.length ?? 0;
  return {
    successRate: results.filter((future) => future.every(({ balance }) => balance >= 0)).length / results.length,
    // Balances in today's dollars across the futures.
    balancePercentiles: Object.fromEntries(
      sampledIndexes(years).map((t) => {
        const sorted = results.map((future) => future[t].inflationAdjustedBalance).sort((a, b) => a - b);
        return [results[0][t].year, { p10: cents(percentile(sorted, 0.1)), p50: cents(percentile(sorted, 0.5)), p90: cents(percentile(sorted, 0.9)) }];
      })
    ),
  };
};

const summarizeDeterministic = (result: MonteCarloResult) =>
  Object.fromEntries(
    sampledIndexes(result.length).map((t) => [
      result[t].year,
      { balance: cents(result[t].inflationAdjustedBalance), monthlyExpenses: cents(result[t].inflationAdjustedMonthlyExpenses) },
    ])
  );

const summarize = (response: MonteCarloResponse) => {
  const { readyLine } = response;
  return {
    mode: response.mode,
    confidence: response.confidence,
    futures: summarizeFutures(response.results),
    deterministic: summarizeDeterministic(response.deterministicResult),
    readyLine: readyLine
      ? {
          startYear: readyLine.startYear,
          endYear: readyLine.endYear,
          workEnd: readyLine.workEnd?.toISOString() ?? null,
          plannedRetirement: readyLine.plannedRetirement?.toISOString() ?? null,
          noLaterThan: readyLine.noLaterThan?.toISOString() ?? null,
          forcedCause: forcedCause(readyLine) ?? null,
          byConfidence: Object.fromEntries(
            Array.from(new Set([...CONFIDENCES, response.confidence]))
              .sort((a, b) => a - b)
              .map((confidence) => {
                const line = readyLineAt(readyLine, confidence / 100);
                const summary = summarizeReadyYears(readyOutcomes(readyLine, line));
                return [
                  confidence,
                  {
                    line: Object.fromEntries(
                      sampledIndexes(line.length).map((k) => [readyLine.startYear + k, cents(line[k])])
                    ),
                    // JSON has no undefined, so missing values are null.
                    summary: Object.fromEntries(
                      Object.entries(summary).map(([key, value]) => [key, value ?? null])
                    ),
                  },
                ];
              })
          ),
        }
      : null,
  };
};

// Dollar amounts, which are rounded to cents. Everything else (rates, shares
// of futures, years) is kept as it is.
const isDollars = (at: string) => /\.(balancePercentiles|deterministic|line)\./.test(at);

/**
 * Whether two summaries match, allowing for floating-point noise (like
 * adding the same amounts in another order). Returns the paths that differ.
 */
const differences = (actual: unknown, expected: unknown, at = ''): string[] => {
  if (typeof actual === 'number' && typeof expected === 'number') {
    // Rounding to cents can move a dollar amount by a cent either way.
    const floor = isDollars(at) ? 0.011 : 1e-12;
    const tolerance = Math.max(floor, Math.abs(expected) * 1e-9);
    return Math.abs(actual - expected) <= tolerance ? [] : [`${at}: ${actual} (expected ${expected})`];
  }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const keys = Array.from(new Set([...Object.keys(actual), ...Object.keys(expected)]));
    return keys.flatMap((key) =>
      differences((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], `${at}.${key}`)
    );
  }
  return actual === expected ? [] : [`${at}: ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`];
};

/** Values in `before` that `after` changes or drops. Keys only in `after` are new results, not changes. */
const changedValues = (after: unknown, before: unknown, at = ''): string[] => {
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    return Object.keys(before).flatMap((key) =>
      changedValues((after as Record<string, unknown>)[key], (before as Record<string, unknown>)[key], `${at}.${key}`)
    );
  }
  return differences(after, before, at).length === 0
    ? []
    : [`${at}: was ${JSON.stringify(before)}, now ${JSON.stringify(after)}`];
};

const scenarioNames = fs
  .readdirSync(SCENARIOS_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

const readScenario = (name: string): SavedSettings =>
  JSON.parse(fs.readFileSync(path.join(SCENARIOS_DIR, `${name}.json`), 'utf8'));

const runScenario = (settings: SavedSettings) => {
  const plan = parsePlanInputs(formDataFor(migrateSettings(settings)));
  return simulatePlan({ ...plan, futures: FUTURES, sequences: SEQUENCES });
};

describe('golden plans', () => {
  const realRandom = Math.random;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(TODAY);
    // Swapped in directly: a jest mock would record each of the millions of
    // calls a plan makes, which takes several times as long as the plan.
    Math.random = seededRandom(SEED);
  });

  afterEach(() => {
    Math.random = realRandom;
    jest.useRealTimers();
  });

  test('there are scenarios to run', () => {
    expect(scenarioNames.length).toBeGreaterThan(0);
  });

  // A renamed or deleted scenario would otherwise leave its old results
  // behind without saying so.
  (UPDATE ? test.skip : test)('every expected result has a scenario', () => {
    const expectedNames = fs
      .readdirSync(EXPECTED_DIR)
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.replace(/\.json$/, ''))
      .sort();
    expect(expectedNames).toEqual(scenarioNames);
  });

  test.each(scenarioNames)('%s', (name) => {
    const actual = summarize(runScenario(readScenario(name)));
    const expectedPath = path.join(EXPECTED_DIR, `${name}.json`);

    if (UPDATE) {
      // Each plan refuses on its own, before writing anything, so running the
      // update again or for one plan (-t) can't slip a change past it.
      if (fs.existsSync(expectedPath)) {
        const before = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
        const changed = changedValues(JSON.parse(JSON.stringify(actual)), before).map((at) => at.slice(1));
        if (changed.length > 0 && recordedVersion()?.resultsVersion === RESULTS_VERSION) {
          throw new Error(
            `The golden results for ${name} changed (${changed.slice(0, 3).join('; ')}${changed.length > 3 ? '; …' : ''}), ` +
              'so saved summaries from before are out of date. ' +
              'Bump RESULTS_VERSION in calculators/MonteCarlo.tsx, then run the update again.'
          );
        }
      }
      fs.mkdirSync(EXPECTED_DIR, { recursive: true });
      fs.writeFileSync(expectedPath, JSON.stringify(actual, null, 2) + '\n');
      return;
    }

    if (!fs.existsSync(expectedPath)) {
      throw new Error(`No expected results for ${name}. Run with UPDATE_GOLDEN=1 to create them.`);
    }
    const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    expect(differences(JSON.parse(JSON.stringify(actual)), expected)).toEqual([]);
  });

  // Life events at Retirement happened before a plan that's already retired
  // starts, so they must not change its results. (A retirement date on the
  // first day of the plan would make them happen in its first year.)
  test('already retired: life events at Retirement do not happen', () => {
    const settings = migrateSettings(readScenario('already-retired-life-event-at-retirement'));
    const atRetirement = settings.life_events.filter((event) => event.on.kind === 'retirement');
    expect(atRetirement.some((event) => Number(event.balanceChange) !== 0)).toBe(true);

    const withEvents = summarize(runScenario(settings));
    Math.random = seededRandom(SEED);
    const withoutEvents = summarize(runScenario({
      ...settings,
      life_events: settings.life_events.filter((event) => event.on.kind !== 'retirement'),
    }));
    expect(withEvents).toEqual(withoutEvents);
  });

  // Runs after the plans, so an update has already written their results.
  test('RESULTS_VERSION goes up when the golden results change', () => {
    const recorded = recordedVersion();
    const expectedHash = fnv1a64(
      fs
        .readdirSync(EXPECTED_DIR)
        .filter((file) => file.endsWith('.json'))
        .sort()
        .map((file) => `${file}\n${fs.readFileSync(path.join(EXPECTED_DIR, file), 'utf8')}`)
        .join('\n')
    );

    if (UPDATE) {
      // The plans have refused any change without a bump, so record what's there.
      fs.writeFileSync(VERSION_PATH, JSON.stringify({ resultsVersion: RESULTS_VERSION, expectedHash }, null, 2) + '\n');
      return;
    }

    if (!recorded) throw new Error('No golden/results-version.json. Run with UPDATE_GOLDEN=1 to create it.');
    if (recorded.expectedHash !== expectedHash) {
      throw new Error('golden/expected changed without UPDATE_GOLDEN=1. Bump RESULTS_VERSION, then run the update.');
    }
    if (recorded.resultsVersion !== RESULTS_VERSION) {
      throw new Error(
        `RESULTS_VERSION is ${RESULTS_VERSION}, but the golden results are for version ${recorded.resultsVersion}. Run with UPDATE_GOLDEN=1 to record it.`
      );
    }
  });
});

// The same plan as life-stages-house-kids-college-downsize, with the college
// dates as named milestones: a milestone is only a name for a date.
test('named milestones give the same results as their dates', () => {
  const expected = (name: string) => fs.readFileSync(path.join(EXPECTED_DIR, `${name}.json`), 'utf8');
  expect(expected('named-milestones-kids-college')).toBe(expected('life-stages-house-kids-college-downsize'));
});
