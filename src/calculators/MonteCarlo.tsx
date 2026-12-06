import { AssetClass, AtRetirement, Inflation, Job, LifeEvent, MonteCarloResult } from "./PlanInputs";
import { averageMarkets, buildCalendar, drawMarkets, endingBy, simulateFutures } from "./Futures";
import { ReadyLineData, computeReadyLine, readyFutures, readyLineAt } from "./ReadyLine";

/**
 * When the plan retires.
 * - 'ready': each simulated future retires once its balance reaches the ready
 *   line at the chosen confidence (the default).
 * - 'date': every future retires on a fixed date.
 * - 'retired': already retired when the plan starts.
 */
export type RetirementMode = 'ready' | 'date' | 'retired';

/**
 * How the futures are simulated. Already retired is simulated as a fixed
 * date before the plan starts (see parsePlanInputs).
 */
export type SimulationMode = Exclude<RetirementMode, 'retired'>;

export const parseRetirementMode = (value?: unknown): RetirementMode =>
  value === 'date' || value === 'retired' ? value : 'ready';

/**
 * The retirement date of a plan that has already retired: the last day
 * before the first simulated year. Not the first day of that year: life
 * events at Retirement would then happen in it, but they happened before
 * the plan starts.
 */
export const alreadyRetiredDate = (startYear: number) => new Date(Date.UTC(startYear - 1, 11, 31));

export const DEFAULT_CONFIDENCE = 90;
export const MIN_CONFIDENCE = 50;
export const MAX_CONFIDENCE = 99;

/** A confidence percentage from the form, kept within the slider's range. */
export const parseConfidence = (value?: unknown): number => {
  const parsed = Math.round(parseFloat(String(value)));
  if (!Number.isFinite(parsed)) return DEFAULT_CONFIDENCE;
  return Math.min(MAX_CONFIDENCE, Math.max(MIN_CONFIDENCE, parsed));
};

export type MonteCarloResponse = {
  mode: SimulationMode;
  /** The first and last simulated years. */
  startYear: number;
  endYear: number;
  /** The confidence (a percentage) the plan was run with. */
  confidence: number;
  /**
   * The simulated futures: retiring on the fixed date, or, in 'ready' mode,
   * retiring when ready at `confidence`.
   */
  results: MonteCarloResult[];
  deterministicResult: MonteCarloResult;
  /**
   * Undefined when there's no retirement year to find: already retired (no
   * work income, or the retirement date is on or before the first simulated
   * year), or no year left to retire in before the end year.
   */
  readyLine?: ReadyLineData;
  /**
   * The plan's named milestones that have a date, for the chart's markers.
   * They don't change the results: each row on one already has its date.
   */
  milestones?: ChartMilestone[];
};

/** The first simulated year: the simulation starts next year. */
export const simulationStartYear = () => new Date().getFullYear() + 1;

const FUTURES = 10000;

/**
 * Which version of the calculation produced a result. Saved scenarios keep a
 * summary of their last run, marked with this, so a change that alters what
 * a saved plan produces must bump it: every older summary then shows as out
 * of date. The golden tests catch such changes, so a PR that updates their
 * expected results bumps this too.
 */
export const RESULTS_VERSION = 1;

/** The plan the form submitted, ready to simulate. */
export const parsePlanInputs = (formData: FormData): PlanInputs => {
  const startingBalance = parseFloat(formData.get('startingBalance') as string) || 0;

  const monthlyExpenses = parseFloat(formData.get('monthlyExpenses') as string) || 0;

  const endYear = parseInt(formData.get('endYear') as string) || 2100;
  const startYear = simulationStartYear();

  const confidence = parseConfidence(formData.get('retirement[confidence]') ?? DEFAULT_CONFIDENCE);
  const retirementMode = parseRetirementMode(formData.get('retirement[mode]'));
  const retirementDateValue = String(formData.get('retirement[date]') ?? '');
  const plannedRetirement =
    retirementMode === 'retired'
      ? alreadyRetiredDate(startYear)
      : retirementMode === 'date' && retirementDateValue.length > 0
        ? new Date(retirementDateValue)
        : undefined;
  // The form needs a date to run a fixed-date plan. Without one, retire when
  // ready rather than letting work income run to the end year.
  const mode: SimulationMode = plannedRetirement ? 'date' : 'ready';

  // "No later than" is only for plans that retire when ready. It ends all
  // income that stops at retirement by that date, as if each row also had
  // "or on this date if sooner". Moving only the forced retirement date
  // wouldn't do: a forced retirement doesn't stop work income, so futures
  // forced out by this date would keep their salary.
  const noLaterThanValue = String(formData.get('retirement[noLaterThan]') ?? '');
  const noLaterThan =
    retirementMode === 'ready' && noLaterThanValue.length > 0 ? new Date(noLaterThanValue) : undefined;

  const jobs = parseJobs(formData).map((job) =>
    noLaterThan && job.atRetirement === 'stops' ? endingBy(job, noLaterThan) : job
  );
  const lifeEvents = parseLifeEvents(formData);
  const assetClasses = zipFormDataArrays(formData, [
    {
      formDataKey: 'asset_classes[][name]',
      resultsKey: 'name',
      isNum: false,
    },
    {
      formDataKey: 'asset_classes[][averageAnnualReturnPercentage]',
      resultsKey: 'averageAnnualReturnPercentage',
      isNum: true,
    },
    {
      formDataKey: 'asset_classes[][standardDeviationPercentage]',
      resultsKey: 'standardDeviationPercentage',
      isNum: true,
    },
    {
      formDataKey: 'asset_classes[][allocationPercentage]',
      resultsKey: 'allocationPercentage',
      isNum: true,
    },
  ]).map((assetClass) => new AssetClass(assetClass));
  const inflation = new Inflation(zipFormDataArrays(formData, [
    {
      formDataKey: 'inflation[averageAnnualReturnPercentage]',
      resultsKey: 'averageAnnualReturnPercentage',
      isNum: true
    },
    {
      formDataKey: 'inflation[standardDeviationPercentage]',
      resultsKey: 'standardDeviationPercentage',
      isNum: true
    },
  ])[0]);

  return {
    startingBalance, monthlyExpenses, jobs, lifeEvents, assetClasses, inflation,
    startYear, endYear, mode, confidence, plannedRetirement, noLaterThan,
  };
};

/** A named milestone, as the chart marks it. */
export type ChartMilestone = { name: string; date: string; year: number };

/** The named milestones the form submitted, without the ones that have no date. */
export const parseChartMilestones = (formData: FormData): ChartMilestone[] => {
  const names = formData.getAll('milestones[][name]').map(String);
  return formData
    .getAll('milestones[][date]')
    .map(String)
    .flatMap((date, index) => {
      const year = new Date(date).getUTCFullYear();
      return date !== '' && Number.isFinite(year) ? [{ name: names[index] ?? '', date, year }] : [];
    });
};

const run = async (formData: FormData): Promise<MonteCarloResponse> => ({
  ...simulatePlan(parsePlanInputs(formData)),
  milestones: parseChartMilestones(formData),
});

type PlanInputs = {
  startingBalance: number;
  monthlyExpenses: number;
  jobs: Job[];
  lifeEvents: LifeEvent[];
  assetClasses: AssetClass[];
  inflation: Inflation;
  startYear: number;
  endYear: number;
  mode: SimulationMode;
  /** A percentage. */
  confidence: number;
  /** The fixed retirement date, in 'date' mode. */
  plannedRetirement?: Date;
  /**
   * The "No later than" date, in 'ready' mode. The jobs already end by it;
   * it's kept to tell why futures were forced to retire.
   */
  noLaterThan?: Date;
  futures?: number;
  /** Random sequences for the ready line. */
  sequences?: number;
};

export const simulatePlan = ({
  startingBalance, monthlyExpenses, jobs, lifeEvents, assetClasses, inflation,
  startYear, endYear, mode, confidence, plannedRetirement, noLaterThan, futures = FUTURES, sequences,
}: PlanInputs): MonteCarloResponse => {
  const years = Math.max(0, endYear - startYear + 1);
  const markets = drawMarkets(assetClasses, inflation, futures, years);
  const average = averageMarkets(assetClasses, inflation, years);

  const readyLine = computeReadyLine({
    startingBalance,
    monthlyExpenses,
    jobs,
    lifeEvents,
    assetClasses,
    inflation,
    endYear,
    startYear,
    markets,
    averageMarkets: average,
    plannedRetirement,
    noLaterThan,
    sequences,
  });

  if (mode === 'ready' && readyLine) {
    return {
      mode,
      startYear,
      endYear,
      confidence,
      ...readyFutures(readyLine, readyLineAt(readyLine, confidence / 100)),
      readyLine,
    };
  }

  // A fixed date, or nothing left to retire from.
  const calendar = buildCalendar({
    startingBalance, monthlyExpenses, jobs, lifeEvents, startYear, endYear,
    retirementDate: plannedRetirement,
  });
  const retirement = { kind: 'date', date: plannedRetirement } as const;

  return {
    mode,
    startYear,
    endYear,
    confidence,
    results: simulateFutures(markets, calendar, retirement, { record: true }).results!,
    deterministicResult: simulateFutures(average, calendar, retirement, { record: true }).results![0],
    readyLine,
  };
};

export default run;

type JobInit = ConstructorParameters<typeof Job>[0];

/**
 * Every field of an income source but its end, in one place, with how each
 * is stored: 'number' fields are parsed as numbers on submit, 'boolean'
 * fields are switches, and 'string' fields are kept as text. The form's
 * settings export and import and parseJobs all read this list, so adding a
 * field here is what makes it saved, restored, and submitted. (Before, each
 * of those had its own copy, and missing one silently dropped the field.)
 * `satisfies` keeps the list in step with the fields Job accepts. The end
 * comes from the Ends picker instead (see incomeEnd).
 */
export const JOB_FIELDS = {
  name: 'string',
  postTaxAnnualIncome: 'number',
  adjustForInflation: 'boolean',
  startDate: 'string',
} as const satisfies Record<Exclude<keyof JobInit, 'endDate' | 'atRetirement'>, 'string' | 'number' | 'boolean'>;

export type JobField = keyof typeof JOB_FIELDS;

/** Job field names, in form order. */
export const JOB_FIELD_NAMES = Object.keys(JOB_FIELDS) as JobField[];

// adjustForInflation is read separately below, by row index.
type SubmittedJobField = Exclude<JobField, 'adjustForInflation'>;

// One zipped form row: 'number' fields arrive parsed, the rest as text.
type SubmittedJobRow = {
  [K in SubmittedJobField]: typeof JOB_FIELDS[K] extends 'number' ? number : string;
} & {
  endKind?: string;
  endDate?: string;
};

/**
 * Checkboxes only appear in FormData when checked, so their values can't be
 * zipped by position like the other fields. Each per-row box submits its
 * row index instead (see MonteCarloForm); these are the checked rows.
 */
const checkedRows = (formData: FormData, key: string) => new Set(formData.getAll(key).map(String));

/**
 * The engine reads an income's end the way it did before the Ends picker:
 * as an income type ('stops' at retirement, or 'unaffected') and an end date.
 * - Retirement: stops at retirement, or on the date if sooner and checked.
 * - A date: on its own date, also after retiring.
 * - Doesn't end: on its own dates, with no end date.
 */
export const incomeEnd = (
  kind: string | undefined,
  date: string | undefined,
  sooner: boolean
): { atRetirement: AtRetirement; endDate: string } => {
  const text = String(date ?? '');
  if (kind === 'date') return { atRetirement: 'unaffected', endDate: text };
  if (kind === 'never') return { atRetirement: 'unaffected', endDate: '' };
  return { atRetirement: 'stops', endDate: sooner ? text : '' };
};

export const parseJobs = (formData: FormData): Job[] => {
  const inflationAdjustedRows = checkedRows(formData, 'jobs[][adjustForInflation]');
  const endsSoonerRows = checkedRows(formData, 'jobs[][endsSooner]');

  const submittedFields = JOB_FIELD_NAMES.filter(
    (field): field is SubmittedJobField => field !== 'adjustForInflation'
  );

  return zipFormDataArrays<SubmittedJobRow>(formData, [
    ...submittedFields.map((field) => ({
      formDataKey: `jobs[][${field}]`,
      resultsKey: field,
      isNum: JOB_FIELDS[field] === 'number',
    })),
    { formDataKey: 'jobs[][endKind]', resultsKey: 'endKind', isNum: false },
    { formDataKey: 'jobs[][endDate]', resultsKey: 'endDate', isNum: false },
  ]).map(({ endKind, endDate, ...job }, index) =>
    new Job({
      ...job,
      adjustForInflation: inflationAdjustedRows.has(String(index)) ? 'on' : '',
      ...incomeEnd(endKind, endDate, endsSoonerRows.has(String(index))),
    })
  );
};

export const parseLifeEvents = (formData: FormData): LifeEvent[] =>
  zipFormDataArrays<{ name: string; balanceChange: string; monthlyExpensesChange: string; onKind?: string; date?: string }>(formData, [
    { formDataKey: 'life_events[][name]', resultsKey: 'name', isNum: false },
    { formDataKey: 'life_events[][balanceChange]', resultsKey: 'balanceChange', isNum: true },
    { formDataKey: 'life_events[][monthlyExpensesChange]', resultsKey: 'monthlyExpensesChange', isNum: true },
    { formDataKey: 'life_events[][onKind]', resultsKey: 'onKind', isNum: false },
    { formDataKey: 'life_events[][date]', resultsKey: 'date', isNum: false },
  ]).map(({ onKind, date, ...lifeEvent }) => {
    const atRetirement = onKind === 'retirement';
    return new LifeEvent({
      ...lifeEvent,
      balanceChange: String(lifeEvent.balanceChange),
      monthlyExpensesChange: String(lifeEvent.monthlyExpensesChange),
      date: atRetirement ? '' : String(date ?? ''),
      atRetirement,
    });
  });

const zipFormDataArrays = <T extends {}>(
  formData: FormData,
  keys: Array<{ isNum: boolean, formDataKey: string, resultsKey: keyof T }>
):T[] => {
  const resultsArray: T[] = [];

  keys.forEach(({ isNum, resultsKey, formDataKey }) => {
    formData.getAll(formDataKey).forEach((value, index) => {
      if (!resultsArray[index]) {
        resultsArray[index] = {} as T;
      }
      resultsArray[index][resultsKey as keyof T] = (isNum ? parseFloat(value as string) || 0 : value) as T[keyof T];
    });
  })

  return resultsArray;
};
