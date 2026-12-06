import { RESULTS_VERSION, SimulationMode, simulatePlan } from './calculators/MonteCarlo';
import { AssetClass, Inflation, Job } from './calculators/PlanInputs';
import { readyLineAt, readyOutcomes, summarizeReadyYears } from './calculators/ReadyLine';
import { MonteCarloSettings, SavedSettings, migrateSettings } from './calculators/Settings';
import {
  canonicalJson,
  cleanSummary,
  describeSummary,
  describeSummaryShort,
  outOfDate,
  parseFingerprint,
  fnv1a64,
  isSummaryCurrent,
  sameRun,
  settingsFingerprint,
  summarizeRun,
} from './resultSummary';

type Overrides = Partial<Omit<MonteCarloSettings, 'retirement'>> & {
  retirement?: Omit<MonteCarloSettings['retirement'], 'noLaterThan'> & { noLaterThan?: string };
};
const settings = ({ retirement, ...overrides }: Overrides = {}): MonteCarloSettings => ({
  version: 2,
  startingBalance: '200000',
  monthlyExpenses: '-3000',
  endYear: '2070',
  retirement: { mode: 'ready', confidence: '90', date: '', noLaterThan: '', ...retirement },
  milestones: [],
  jobs: [],
  life_events: [],
  inflation: { averageAnnualReturnPercentage: '2.5', standardDeviationPercentage: '1' },
  asset_classes: [],
  ...overrides,
});

// A settings file from before version 2: income with an end date and a type,
// a life event with an "At retirement" switch, and (unless left out, as in
// files from before it was a setting) retirement without "No later than".
const version1 = (overrides: Record<string, unknown> = {}): SavedSettings => ({
  startingBalance: '200000',
  monthlyExpenses: '-3000',
  endYear: '2070',
  retirement: { mode: 'ready', confidence: '90', date: '' },
  jobs: [{ name: 'Job', postTaxAnnualIncome: '70000', adjustForInflation: true, startDate: '', endDate: '2040-01-01', atRetirement: 'stops' }],
  life_events: [{ name: 'House', date: '', balanceChange: '-50000', monthlyExpensesChange: '0', atRetirement: true }],
  inflation: { averageAnnualReturnPercentage: '2.5', standardDeviationPercentage: '1' },
  asset_classes: [],
  ...overrides,
} as unknown as SavedSettings);

describe('fnv1a64', () => {
  test('matches the published FNV-1a 64-bit values', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64('foobar')).toBe('85944171f73967e8');
  });

  test('hashes text as UTF-8', () => {
    expect(fnv1a64('é')).not.toBe(fnv1a64('e'));
    expect(fnv1a64('Zürich 🏠')).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('canonicalJson', () => {
  test('sorts keys at every level, keeps array order, and leaves out undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: undefined } })).toBe('{"a":{"d":[2,1]},"b":1}');
    expect(canonicalJson({ a: { c: 1, d: 2 }, b: 1 })).toBe(canonicalJson({ b: 1, a: { d: 2, c: 1 } }));
  });
});

describe('settingsFingerprint', () => {
  test('is the calculation version, the first simulated year, and a hash of the settings', () => {
    expect(settingsFingerprint(settings(), 2027)).toMatch(new RegExp(`^${RESULTS_VERSION}:2027:[0-9a-f]{16}$`));
    expect(settingsFingerprint(settings())).toBe(settingsFingerprint(settings(), new Date().getFullYear() + 1));
  });

  test("doesn't depend on key order, but does on every value", () => {
    const reversed = (value: object) => Object.fromEntries(Object.entries(value).reverse());
    const original = settings();
    const reordered = { ...reversed(original), retirement: reversed(original.retirement!) } as MonteCarloSettings;
    expect(Object.keys(reordered)[0]).not.toBe(Object.keys(original)[0]);
    expect(settingsFingerprint(reordered)).toBe(settingsFingerprint(settings()));
    expect(settingsFingerprint(settings({ startingBalance: '200001' }))).not.toBe(settingsFingerprint(settings()));
    expect(settingsFingerprint(settings({ retirement: { mode: 'ready', confidence: '85', date: '' } })))
      .not.toBe(settingsFingerprint(settings()));
  });

  test('named milestones: a plan saved before them keeps its fingerprint; only milestone dates count', () => {
    const job = (end: object) => ({ name: 'Job', postTaxAnnualIncome: '60000', adjustForInflation: true, startDate: '', end });
    const onDate = settings({ jobs: [job({ kind: 'date', date: '2040-07-01' })] as MonteCarloSettings['jobs'] });
    const { milestones, ...savedBefore } = onDate;
    // Pinned: what the app gave for this plan before named milestones existed.
    const before = `${RESULTS_VERSION}:2027:e897719f150a1747`;
    expect(settingsFingerprint(savedBefore as SavedSettings, 2027)).toBe(before);
    expect(settingsFingerprint(onDate, 2027)).toBe(before);

    const onMilestone = (name: string, date: string) =>
      settings({
        milestones: [{ id: 'm1', name, date }],
        jobs: [job({ kind: 'milestone', id: 'm1' })] as MonteCarloSettings['jobs'],
      });
    expect(settingsFingerprint(onMilestone('Alex retires', '2040-07-01'), 2027)).toBe(before);
    expect(settingsFingerprint(onMilestone('Renamed', '2040-07-01'), 2027)).toBe(before);
    expect(settingsFingerprint(onMilestone('Alex retires', '2041-07-01'), 2027)).not.toBe(before);
    expect(sameRun(onMilestone('Alex retires', '2040-07-01'), onDate)).toBe(true);
  });

  test('a file from before version 2 matches the same plan saved today', () => {
    expect(settingsFingerprint(version1())).toBe(settingsFingerprint(migrateSettings(version1())));
    expect(settingsFingerprint(version1({ retirement: undefined })))
      .toBe(settingsFingerprint(migrateSettings(version1({ retirement: undefined }))));
    expect(settingsFingerprint(version1())).not.toBe(settingsFingerprint(version1({ startingBalance: '1' })));
  });

  test('a summary is current only for the settings it was made from', () => {
    const summary = { mode: 'ready' as const, successRate: 0.9, confidence: 90, fingerprint: settingsFingerprint(settings()) };
    expect(isSummaryCurrent(summary, settings())).toBe(true);
    expect(isSummaryCurrent(summary, settings({ endYear: '2071' }))).toBe(false);
    // From an older calculation, or a run that started in another year.
    expect(isSummaryCurrent({ ...summary, fingerprint: summary.fingerprint.replace(/^\d+:/, '0:') }, settings())).toBe(false);
    const lastYear = { ...summary, fingerprint: settingsFingerprint(settings(), new Date().getFullYear()) };
    expect(isSummaryCurrent(lastYear, settings())).toBe(false);
    expect(isSummaryCurrent(lastYear, settings(), new Date().getFullYear())).toBe(true);
  });
});

describe('sameRun', () => {
  test('only the desired success rate may differ', () => {
    expect(sameRun(settings(), settings({ retirement: { mode: 'ready', confidence: '75', date: '' } }))).toBe(true);
    expect(sameRun(settings(), settings({ retirement: { mode: 'date', confidence: '90', date: '2040-01-01' } }))).toBe(false);
    expect(sameRun(settings(), settings({ monthlyExpenses: '-3001' }))).toBe(false);
    expect(sameRun(version1(), migrateSettings(version1()))).toBe(true);
    expect(sameRun(version1({ retirement: undefined }), migrateSettings(version1({ retirement: undefined })))).toBe(true);
    expect(sameRun(version1(), migrateSettings(version1({ startingBalance: '1' })))).toBe(false);
  });
});

describe('summarizeRun', () => {
  const startYear = new Date().getFullYear() + 1;
  const response = (mode: SimulationMode, { income = true, endYear = startYear + 40 } = {}) =>
    simulatePlan({
      startingBalance: 200000,
      monthlyExpenses: -3000,
      jobs: income
        ? [new Job({ name: '', postTaxAnnualIncome: '70000', adjustForInflation: 'on', startDate: '', endDate: '', atRetirement: 'stops' })]
        : [],
      lifeEvents: [],
      assetClasses: [new AssetClass({ name: 'Stocks', allocationPercentage: 100, averageAnnualReturnPercentage: 7, standardDeviationPercentage: 15 })],
      inflation: new Inflation({ averageAnnualReturnPercentage: 2.5, standardDeviationPercentage: 1 }),
      startYear,
      endYear,
      mode,
      confidence: 90,
      plannedRetirement: mode === 'date' ? new Date(`${startYear + 12}-07-01`) : undefined,
      futures: 20,
      sequences: 200,
    });

  test('retiring when ready: the success rate and median ready year at the settings\' own rate', () => {
    const run = response('ready');
    const at75 = settings({ retirement: { mode: 'ready', confidence: '75', date: '' } });
    const expected = summarizeReadyYears(readyOutcomes(run.readyLine!, readyLineAt(run.readyLine!, 0.75)));
    expect(summarizeRun(run, at75)).toEqual({
      mode: 'ready',
      successRate: expected.successRate,
      ...(expected.median !== undefined ? { medianReadyYear: expected.median } : {}),
      confidence: 75,
      fingerprint: settingsFingerprint(at75, startYear),
      startYear,
    });
  });

  test('on a fixed date: the share of futures that never go below zero, and the year', () => {
    const run = response('date');
    const dated = settings({ retirement: { mode: 'date', confidence: '90', date: `${startYear + 12}-07-01` } });
    const successes = run.results.filter((result) => result.every(({ balance }) => balance >= 0)).length;
    expect(summarizeRun(run, dated)).toEqual({
      mode: 'date',
      successRate: successes / run.results.length,
      plannedRetirementYear: startYear + 12,
      confidence: 90,
      fingerprint: settingsFingerprint(dated),
      startYear,
    });
  });

  test('uses the year the run started in', () => {
    const run = { ...response('date'), startYear: 2020 };
    expect(summarizeRun(run, settings()).fingerprint).toBe(settingsFingerprint(settings(), 2020));
    expect(summarizeRun(run, settings()).startYear).toBe(2020);
  });

  test('with no years left to retire in, there is no ready year, but that is not "already retired"', () => {
    const run = response('ready', { endYear: startYear });
    expect(run.readyLine).toBeUndefined();
    const summary = summarizeRun(run, settings());
    expect(summary.alreadyRetired).toBeUndefined();
    expect(describeSummary(summary)).toMatch(/never ready$/);
  });

  test('reads the desired success rate as the run does, and leaves out a planned year it cannot read', () => {
    const run = response('date');
    // Missing (an older file) or out of range: the run's default and limits.
    const olderFile = { ...settings(), version: undefined, retirement: undefined } as unknown as SavedSettings;
    expect(summarizeRun(run, olderFile).confidence).toBe(90);
    expect(summarizeRun(run, settings({ retirement: { mode: 'ready', confidence: '120', date: '' } })).confidence).toBe(99);
    const noDate = summarizeRun(run, settings({ retirement: { mode: 'date', confidence: '90', date: '' } }));
    expect(noDate.mode).toBe('date');
    expect(noDate.plannedRetirementYear).toBeUndefined();
    expect(summarizeRun(run, settings({ retirement: { mode: 'date', confidence: '90', date: 'soon' } })).plannedRetirementYear)
      .toBeUndefined();
  });

  test('a plan set to "Already retired" reads "already retired", like one with no work income', () => {
    // It runs as a fixed date before the plan starts.
    const retired = settings({ retirement: { mode: 'retired', confidence: '90', date: '' } });
    const summary = summarizeRun(response('date'), retired);
    expect(summary).toMatchObject({ mode: 'ready', alreadyRetired: true });
    expect(summary.plannedRetirementYear).toBeUndefined();
    expect(describeSummary(summary)).toMatch(/· already retired$/);
    expect(cleanSummary(JSON.parse(JSON.stringify(summary)))).toEqual(summary);
  });

  test('with no work income, there is no ready year to find', () => {
    const summary = summarizeRun(response('ready', { income: false }), settings());
    expect(summary).toMatchObject({ mode: 'ready', alreadyRetired: true });
    expect(summary.medianReadyYear).toBeUndefined();
  });
});

describe('cleanSummary', () => {
  const good = { mode: 'ready', successRate: 0.9, medianReadyYear: 2040, confidence: 90, fingerprint: '1:abc' };

  test('keeps a usable summary and drops what it is not', () => {
    expect(cleanSummary({ ...good, extra: 'x' })).toEqual(good);
    expect(cleanSummary({ ...good, mode: 'soon' })).toBeUndefined();
    expect(cleanSummary({ ...good, successRate: 1.5 })).toBeUndefined();
    expect(cleanSummary({ ...good, startYear: 2027 })).toEqual({ ...good, startYear: 2027 });
    expect(cleanSummary({ ...good, startYear: '2027' })).toBeUndefined();
    expect(cleanSummary({ ...good, medianReadyYear: '2040' })).toBeUndefined();
    expect(cleanSummary({ ...good, fingerprint: 1 })).toBeUndefined();
    expect(cleanSummary('89%')).toBeUndefined();
  });

  test('keeps "already retired" and a planned year only when they are usable', () => {
    const retired = { mode: 'ready', successRate: 0.5, alreadyRetired: true, confidence: 90, fingerprint: '1:abc' };
    expect(cleanSummary(retired)).toEqual(retired);
    expect(cleanSummary({ ...retired, alreadyRetired: 'yes' })).toBeUndefined();
    expect(cleanSummary({ ...retired, alreadyRetired: false })).toBeUndefined();
    const dated = { mode: 'date', successRate: 0.8, plannedRetirementYear: 2045, confidence: 90, fingerprint: '1:abc' };
    expect(cleanSummary(dated)).toEqual(dated);
    expect(cleanSummary({ ...dated, plannedRetirementYear: 2045.5 })).toBeUndefined();
  });
});

describe('describeSummary', () => {
  const base = { confidence: 90, fingerprint: '1:abc' };
  test('says the success rate, then when', () => {
    expect(describeSummary({ ...base, mode: 'ready', successRate: 0.894, medianReadyYear: 2040 })).toBe('89% · ready 2040');
    expect(describeSummary({ ...base, mode: 'ready', successRate: 0.4 })).toBe('40% · never ready');
    expect(describeSummary({ ...base, mode: 'ready', successRate: 0.5, alreadyRetired: true })).toBe('50% · already retired');
    expect(describeSummary({ ...base, mode: 'date', successRate: 0.8, plannedRetirementYear: 2045 })).toBe('80% · retire 2045');
  });

  test('never rounds to 100% or 0% unless it is', () => {
    expect(describeSummary({ ...base, mode: 'date', successRate: 0.998 })).toBe('99%');
    expect(describeSummary({ ...base, mode: 'date', successRate: 0.002 })).toBe('1%');
    expect(describeSummary({ ...base, mode: 'date', successRate: 1 })).toBe('100%');
  });
});

describe('describeSummaryShort', () => {
  const base = { confidence: 90, fingerprint: '1:abc' };
  test('says the success rate, then the year, in few words', () => {
    expect(describeSummaryShort({ ...base, mode: 'ready', successRate: 0.894, medianReadyYear: 2040 })).toBe('89% · 2040');
    expect(describeSummaryShort({ ...base, mode: 'ready', successRate: 0.4 })).toBe('40% · never');
    expect(describeSummaryShort({ ...base, mode: 'ready', successRate: 0.5, alreadyRetired: true })).toBe('50% · retired');
    expect(describeSummaryShort({ ...base, mode: 'date', successRate: 0.8, plannedRetirementYear: 2045 })).toBe('80% · retire 2045');
    expect(describeSummaryShort({ ...base, mode: 'date', successRate: 0.998 })).toBe('99%');
  });
});

describe('parseFingerprint', () => {
  test('reads back the version and year a fingerprint was made with', () => {
    expect(parseFingerprint(settingsFingerprint(settings(), 2027))).toEqual({ version: RESULTS_VERSION, startYear: 2027 });
  });
});

describe('outOfDate', () => {
  const summary = (fingerprint: string, startYear?: number) => ({
    mode: 'ready' as const, successRate: 0.9, confidence: 90, fingerprint, ...(startYear ? { startYear } : {}),
  });
  test('is nothing while the summary is current', () => {
    expect(outOfDate(summary(settingsFingerprint(settings(), 2027), 2027), settings(), 2027)).toBeUndefined();
  });

  test('from an earlier year, says when it ran and to update the balance', () => {
    expect(outOfDate(summary(settingsFingerprint(settings(), 2026), 2026), settings(), 2027)).toEqual({
      label: 'From 2025',
      hint: 'Update the starting balance, then run it again.',
    });
  });

  test('from an older calculation, says the calculation changed', () => {
    const older = summary(settingsFingerprint(settings(), 2027).replace(/^\d+:/, '0:'), 2027);
    expect(outOfDate(older, settings(), 2027)).toEqual({
      label: 'out of date',
      hint: 'The calculation changed since this ran. Run it again.',
    });
  });

  test('from an older calculation and an earlier year, the calculation comes first', () => {
    const both = summary(settingsFingerprint(settings(), 2026).replace(/^\d+:/, '0:'), 2026);
    expect(outOfDate(both, settings(), 2027)?.hint).toBe('The calculation changed since this ran. Run it again.');
  });

  test('saved before the year was kept, reads the year from the fingerprint', () => {
    expect(outOfDate(summary(settingsFingerprint(settings(), 2026)), settings(), 2027)).toEqual({
      label: 'From 2025',
      hint: 'Update the starting balance, then run it again.',
    });
  });

  test('stale for any other reason, just says to run it again', () => {
    const otherSettings = summary(settingsFingerprint(settings({ startingBalance: '1' }), 2027), 2027);
    expect(outOfDate(otherSettings, settings(), 2027)).toEqual({ label: 'out of date', hint: 'Run it again for current results.' });
  });
});
