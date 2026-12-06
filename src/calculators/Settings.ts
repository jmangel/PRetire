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
 * - 'milestone': on a named milestone's date, like 'date'.
 */
export type IncomeEnd =
  | { kind: 'retirement'; date: string }
  | { kind: 'date'; date: string }
  | { kind: 'never' }
  | { kind: 'milestone'; id: string };

/** When a life event happens: at retirement, on a date, or on a named milestone. */
export type LifeEventDate = { kind: 'retirement' } | { kind: 'date'; date: string } | { kind: 'milestone'; id: string };

/**
 * A named date, like "Alex retires" or "Kids start college", that income
 * ends and life events can use. Rows point to it by id, so editing its date
 * moves them all.
 */
export type Milestone = { id: string; name: string; date: string };

/** A milestone's name as the app shows it. */
export const milestoneName = (name: string) => name.trim() || 'Unnamed milestone';

/** Sorts milestones by date (YYYY-MM-DD, so as text). Equal dates keep their order. */
export const byMilestoneDate = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;

/** A milestone's date, or '' when there's no milestone with this id. */
export const milestoneDate = (milestones: Milestone[], id: string) =>
  milestones.find((milestone) => milestone.id === id)?.date ?? '';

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
  /** Named milestones, in the order the Basic Settings tab lists them. */
  milestones: Milestone[];
  jobs: JobSettings[];
  life_events: LifeEventSettings[];
} & MarketSettings;

/** A version 2 file saved before named milestones, which has none. */
type SettingsWithoutMilestones = Omit<MonteCarloSettings, 'milestones'> & { milestones?: Milestone[] };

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
export type SavedSettings = MonteCarloSettings | SettingsWithoutMilestones | SettingsVersion1;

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
  if (imported.version === SETTINGS_VERSION) return withMilestones(imported);
  // The types allow no other version, but a file can hold anything. Files
  // are checked with hasKnownSettingsVersion before they get here.
  if (!hasKnownSettingsVersion(imported)) {
    throw new Error(`Unknown settings version: ${JSON.stringify((imported as { version?: unknown }).version)}`);
  }
  return toVersion2(withRetirement(imported));
};

/**
 * The settings as the simulation sees them: each row on a named milestone
 * is on that milestone's date instead, and the milestone list is left out.
 * So renaming a milestone doesn't change a plan's results, and a plan
 * saved before named milestones gives the same fingerprint as before.
 */
export const withMilestoneDates = (saved: SavedSettings): Omit<MonteCarloSettings, 'milestones'> => {
  const { milestones, ...settings } = migrateSettings(saved);
  const onDate = (id: string) => ({ kind: 'date' as const, date: milestoneDate(milestones, id) });
  return {
    ...settings,
    jobs: settings.jobs.map((job) => (job.end?.kind === 'milestone' ? { ...job, end: onDate(job.end.id) } : job)),
    life_events: settings.life_events.map((event) =>
      event.on?.kind === 'milestone' ? { ...event, on: onDate(event.on.id) } : event
    ),
  };
};

/**
 * Files saved before named milestones have none. A row that points to a
 * milestone the file doesn't have (an edited file) gets a blank date
 * instead, as the form shows it.
 */
const withMilestones = (settings: SettingsWithoutMilestones): MonteCarloSettings => {
  const milestones = Array.isArray(settings.milestones) ? settings.milestones : [];
  const known = (id: string) => milestones.some((milestone) => milestone.id === id);
  return {
    ...settings,
    milestones,
    jobs: settings.jobs.map((job) =>
      job.end?.kind === 'milestone' && !known(job.end.id) ? { ...job, end: { kind: 'date', date: '' } } : job
    ),
    life_events: settings.life_events.map((event) =>
      event.on?.kind === 'milestone' && !known(event.on.id) ? { ...event, on: { kind: 'date', date: '' } } : event
    ),
  };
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
    milestones: [],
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
