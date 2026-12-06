import { Job, parseAtRetirement, workIncomeEndDate } from './PlanInputs';
import { DEFAULT_CONFIDENCE, JOB_FIELDS, JobField, RetirementMode } from './MonteCarlo';

/*
 * The settings file the form exports and imports, and how files saved by
 * earlier versions are brought up to date.
 */

export const SETTINGS_VERSION = 2;

/**
 * When an income source ends.
 * - 'retirement': when the plan retires, or on `date` if that's sooner (a
 *   job change). A blank date means only at retirement.
 * - 'date': on `date`, also after retiring (part-time work, rent for some
 *   years).
 * - 'never': runs to the end year (Social Security, a pension).
 * Named milestones will add their own kind here.
 */
export type IncomeEnd =
  | { kind: 'retirement'; date: string }
  | { kind: 'date'; date: string }
  | { kind: 'never' };

/** When a life event happens: at retirement, or on a date. */
export type LifeEventDate = { kind: 'retirement' } | { kind: 'date'; date: string };

// One exported income source: switches are saved as booleans, every other
// field as text, and the end as an IncomeEnd.
export type JobSettings = {
  [K in JobField]: typeof JOB_FIELDS[K] extends 'boolean' ? boolean : string;
} & {
  end: IncomeEnd;
};

type RetirementSettings = {
  mode: RetirementMode;
  confidence: string;
  date: string;
  /** Blank, or a date by which a plan that retires when ready retires anyway. */
  noLaterThan: string;
};

type LifeEventSettings = {
  name: string;
  balanceChange: string;
  monthlyExpensesChange: string;
  on: LifeEventDate;
};

type MarketSettings = {
  inflation: {
    averageAnnualReturnPercentage: string;
    standardDeviationPercentage: string;
  };
  asset_classes: Array<{
    name: string;
    allocationPercentage: string;
    averageAnnualReturnPercentage: string;
    standardDeviationPercentage: string;
  }>;
};

/** The settings file the form exports now. */
export type MonteCarloSettings = {
  version: typeof SETTINGS_VERSION;
  startingBalance: string;
  monthlyExpenses: string;
  endYear: string;
  retirement: RetirementSettings;
  jobs: JobSettings[];
  life_events: LifeEventSettings[];
} & MarketSettings;

/**
 * A settings file saved before version 2, which had no version number.
 * Income had a type and an end date, and life events an "At retirement"
 * switch.
 */
type SettingsVersion1 = {
  version?: undefined;
  startingBalance: string;
  monthlyExpenses: string;
  endYear: string;
  // Missing in settings files saved before retirement was its own setting.
  retirement?: { mode: 'ready' | 'date'; confidence: string; date: string };
  jobs: Array<
    { [K in JobField]: typeof JOB_FIELDS[K] extends 'boolean' ? boolean : string } & {
      endDate: string;
      // Missing in settings files saved before income had a type.
      atRetirement?: string;
    }
  >;
  life_events: Array<{
    name: string;
    date: string;
    balanceChange: string;
    monthlyExpensesChange: string;
    // Missing in settings files saved before this option existed.
    atRetirement?: boolean;
  }>;
} & MarketSettings;

/**
 * A settings file of any version: saved scenarios and imported files can
 * be older than the form. migrateSettings brings them up to date.
 */
export type SavedSettings = MonteCarloSettings | SettingsVersion1;

/**
 * Whether migrateSettings can read this file: version 2, or version 1, which
 * has no version. A file from a newer app (or with a version this app never
 * wrote) can't be read as version 1.
 */
export const hasKnownSettingsVersion = (settings: object) => {
  const { version } = settings as { version?: unknown };
  return version === undefined || version === SETTINGS_VERSION;
};

/**
 * Brings a settings file saved by an earlier version up to date, so it gives
 * the same results it did then.
 */
export const migrateSettings = (imported: SavedSettings): MonteCarloSettings => {
  if (imported.version === SETTINGS_VERSION) return imported;
  // The types allow no other version, but a file can hold anything. Files
  // are checked with hasKnownSettingsVersion before they get here.
  if (!hasKnownSettingsVersion(imported)) {
    throw new Error(`Unknown settings version: ${JSON.stringify((imported as { version?: unknown }).version)}`);
  }
  return toVersion2(withRetirement(imported));
};

/**
 * Files from before income had a type ("At retirement") ran every income
 * source on its own dates. Rows with an end date become work income and rows
 * without one become other income, which keeps paying on its own dates as
 * before. (A blank end date then meant income that runs to the end year,
 * like Social Security or a job you'd "work to the grave".)
 *
 * Files from before retirement was its own setting worked out the retirement
 * date from the income: the last end date among work income. Those open on
 * that fixed date. The end dates that marked retirement are cleared, since
 * the retirement setting now covers them and a work income end date means
 * "ends before retirement" (like a job change). Without such a date (some
 * work income had no end date, or there was none), the plan retires when
 * ready.
 */
const withRetirement = (imported: SettingsVersion1): SettingsVersion1 => {
  if (imported.retirement) return imported;

  const settings = {
    ...imported,
    jobs: imported.jobs.map((job) =>
      job.atRetirement === undefined
        ? { ...job, atRetirement: String(job.endDate ?? '') === '' ? 'unaffected' : 'stops' }
        : job
    ),
  };
  const jobs = settings.jobs.map(
    (job) =>
      new Job({
        name: String(job.name ?? ''),
        postTaxAnnualIncome: String(job.postTaxAnnualIncome ?? ''),
        adjustForInflation: job.adjustForInflation ? 'on' : '',
        startDate: String(job.startDate ?? ''),
        endDate: String(job.endDate ?? ''),
        atRetirement: job.atRetirement,
      })
  );
  const retirementDate = workIncomeEndDate(jobs);
  if (!retirementDate) {
    return {
      ...settings,
      retirement: { mode: 'ready', confidence: String(DEFAULT_CONFIDENCE), date: '' },
    };
  }

  const endsAtRetirement = (index: number) =>
    jobs[index].atRetirement === 'stops' && jobs[index].endDate?.getTime() === retirementDate.getTime();
  return {
    ...settings,
    retirement: {
      mode: 'date',
      confidence: String(DEFAULT_CONFIDENCE),
      date: settings.jobs[jobs.findIndex((_, index) => endsAtRetirement(index))].endDate,
    },
    jobs: settings.jobs.map((job, index) => (endsAtRetirement(index) ? { ...job, endDate: '' } : job)),
  };
};

/**
 * Version 2 replaced the income type and end date with when the income
 * ends, and the life event "At retirement" switch with its date, which can
 * be Retirement. Work income ends at Retirement, or on its end date if
 * sooner; other income ends on its end date, or never. Version 1 had no
 * "Already retired": a fixed date before the plan starts stays one, which
 * gives the same results.
 */
const toVersion2 = (settings: SettingsVersion1): MonteCarloSettings => {
  const retirement = settings.retirement!;
  return {
    ...settings,
    version: SETTINGS_VERSION,
    retirement: { ...retirement, noLaterThan: '' },
    jobs: settings.jobs.map(({ endDate, atRetirement, ...job }) => {
      const date = String(endDate ?? '');
      let end: IncomeEnd;
      if (parseAtRetirement(atRetirement) === 'stops') end = { kind: 'retirement', date };
      else end = date === '' ? { kind: 'never' } : { kind: 'date', date };
      return { ...job, end };
    }),
    life_events: settings.life_events.map(({ date, atRetirement, ...event }) => ({
      ...event,
      on: atRetirement ? { kind: 'retirement' } : { kind: 'date', date: String(date ?? '') },
    })),
  };
};
