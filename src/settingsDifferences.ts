import { MonteCarloSettings, SavedSettings, migrateSettings, withMilestoneDates } from './calculators/Settings';
import { canonicalJson } from './resultSummary';

const dollars = (text: string) => {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value)
    ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
    : text.trim() || 'blank';
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// A row someone filled in, as opposed to the blank row the form always shows.
// Only text counts, including the date of an income end or a life event: a
// blank row still has an end kind ("Retirement") and a date kind.
const isFilledIn = (row: Record<string, unknown>) =>
  Object.values(row).some((value) => {
    const text = value && typeof value === 'object' ? (value as { date?: unknown }).date : value;
    return typeof text === 'string' && text.trim() !== '' && text.trim() !== '0';
  });

/** Compare two lists of rows: by how many there are, then by what's in them. */
const compareRows = (
  label: string,
  [one, many]: [string, string],
  a: Array<Record<string, unknown>>,
  b: Array<Record<string, unknown>>
): string | null => {
  const filledA = a.filter(isFilledIn);
  const filledB = b.filter(isFilledIn);
  if (filledA.length !== filledB.length) {
    return `${label}: ${plural(filledA.length, one, many)} vs ${plural(filledB.length, one, many)}`;
  }
  return JSON.stringify(filledA) === JSON.stringify(filledB) ? null : `${label}: same number, different details`;
};

const retireWhen = ({ retirement }: Pick<MonteCarloSettings, 'retirement'>) => {
  if (retirement.mode === 'retired') return 'already retired';
  if (retirement.mode === 'date') return `on ${retirement.date || 'a date not set yet'}`;
  return 'when ready';
};

/**
 * Whether two scenarios' settings are the same, field for field (after
 * bringing older files up to date). Unlike describeDifferences, which says
 * what a person would see, this also sees a row moved to a milestone with
 * the same date, spaces around a value, and fields the form hides.
 */
export const sameSettings = (a: SavedSettings, b: SavedSettings): boolean =>
  canonicalJson(migrateSettings(a)) === canonicalJson(migrateSettings(b));

/**
 * The settings that differ between two scenarios, in words, for telling
 * apart scenarios that have the same tags. The app can say what differs,
 * not what to call the difference, so it's up to the user to tag it.
 *
 * Scenarios can be saved by different versions, so both are brought up to
 * date first: otherwise an old and a new scenario would differ in format
 * alone. Rows on a named milestone compare by its date, and the milestones
 * by name and date.
 */
export const describeDifferences = (savedA: SavedSettings, savedB: SavedSettings): string[] => {
  const a = withMilestoneDates(savedA);
  const b = withMilestoneDates(savedB);
  const namedDates = (saved: SavedSettings) => migrateSettings(saved).milestones.map(({ name, date }) => ({ name, date }));
  const differences: string[] = [];
  const compare = (label: string, x: string, y: string, format: (text: string) => string = (t) => t) => {
    if (x.trim() !== y.trim()) differences.push(`${label}: ${format(x)} vs ${format(y)}`);
  };
  compare('Starting balance', a.startingBalance, b.startingBalance, dollars);
  compare('Monthly expenses', a.monthlyExpenses, b.monthlyExpenses, dollars);
  compare('Ending year', a.endYear, b.endYear);
  compare('Retire', retireWhen(a), retireWhen(b));
  // "No later than" only applies when retiring when ready.
  if (a.retirement.mode === 'ready' && b.retirement.mode === 'ready') {
    compare('No later than', a.retirement.noLaterThan, b.retirement.noLaterThan, (t) => t.trim() || 'none');
  }
  compare('Desired success rate', a.retirement.confidence, b.retirement.confidence, (t) => `${t}%`);
  [
    compareRows('Milestones', ['milestone', 'milestones'], namedDates(savedA), namedDates(savedB)),
    compareRows('Income', ['income source', 'income sources'], a.jobs, b.jobs),
    compareRows('Life events', ['life event', 'life events'], a.life_events, b.life_events),
    compareRows('Asset allocation', ['asset class', 'asset classes'], a.asset_classes, b.asset_classes),
  ].forEach((difference) => difference && differences.push(difference));
  const inflation = (s: Pick<MonteCarloSettings, 'inflation'>) =>
    `${s.inflation.averageAnnualReturnPercentage}% ± ${s.inflation.standardDeviationPercentage}%`;
  compare('Inflation', inflation(a), inflation(b));
  return differences;
};
