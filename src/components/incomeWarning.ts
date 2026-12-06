import { RetirementMode } from '../calculators/MonteCarlo';
import { formatPlannedDate } from '../formatDate';
import { MilestoneDate } from './MilestoneDatePicker';

const DID_YOU_MEAN = 'Did you mean "Doesn\'t end"?';

/**
 * A warning for income that ends at Retirement but may never pay: it starts
 * later than some futures retire (for example Social Security entered as
 * "Retirement"). Undefined when there's nothing to warn about.
 *
 * Dates are date-input values (YYYY-MM-DD), which compare as text.
 */
export const incomeNeverPaysWarning = ({
  income,
  startDate,
  end,
  mode,
  retirementDate,
  noLaterThan = '',
  planStart,
}: {
  /** The yearly income as typed. A blank row gets no warning. */
  income: string;
  startDate: string;
  end: MilestoneDate;
  mode: RetirementMode;
  /** The "On a date" retirement date. */
  retirementDate: string;
  /** The "No later than" date, or '' when it doesn't apply. */
  noLaterThan?: string;
  /** The first day of the simulation. */
  planStart: string;
}): string | undefined => {
  if (end.kind !== 'retirement' || !(Number(income) > 0)) return undefined;
  // Retirement happened before the plan starts, so this never pays at all.
  if (mode === 'retired') {
    return `You're already retired, so income that ends at Retirement never pays. ${DID_YOU_MEAN}`;
  }
  if (mode === 'date') {
    if (retirementDate === '') return undefined;
    const on = formatPlannedDate(new Date(retirementDate));
    // Like already retired, whenever the income starts. (An end date is the
    // first day without the income, so retiring on the first day of the plan
    // counts too.)
    if (retirementDate <= planStart) {
      return `This income ends when you retire on ${on}, by the time the plan starts, so it never pays. ${DID_YOU_MEAN}`;
    }
    if (startDate === '' || retirementDate > startDate) return undefined;
    return `This income ends when you retire on ${on}, before it starts, so it never pays. ${DID_YOU_MEAN}`;
  }
  // When ready, "No later than" ends this income by that date in every
  // future, as the engine does.
  if (noLaterThan !== '') {
    const by = formatPlannedDate(new Date(noLaterThan));
    if (noLaterThan <= planStart) {
      return `This income ends by your "No later than" date, ${by}, by the time the plan starts, so it never pays. ${DID_YOU_MEAN}`;
    }
    if (startDate !== '' && noLaterThan <= startDate) {
      return `This income ends by your "No later than" date, ${by}, before it starts, so it never pays. ${DID_YOU_MEAN}`;
    }
  }
  // When ready, a future retires at the end of a year, so work income stops
  // on Jan 1 of the next year at the earliest. Income that starts in the
  // plan's first year (or has started) always pays for a while.
  if (startDate === '') return undefined;
  const startYear = new Date(startDate).getUTCFullYear();
  if (startYear <= Number(planStart.slice(0, 4))) return undefined;
  return `This income ends when you retire. In futures that retire before ${startYear}, it never pays. ${DID_YOU_MEAN}`;
};
