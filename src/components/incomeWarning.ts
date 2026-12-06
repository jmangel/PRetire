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
  planStart,
}: {
  /** The yearly income as typed. A blank row gets no warning. */
  income: string;
  startDate: string;
  end: MilestoneDate;
  mode: RetirementMode;
  /** The "On a date" retirement date. */
  retirementDate: string;
  /** The first day of the simulation. */
  planStart: string;
}): string | undefined => {
  if (end.kind !== 'retirement' || !(Number(income) > 0)) return undefined;
  // Retirement happened before the plan starts, so this never pays at all.
  if (mode === 'retired') {
    return `You're already retired, so income that ends at Retirement never pays. ${DID_YOU_MEAN}`;
  }
  // Income that has already started pays until retirement.
  if (startDate === '' || startDate <= planStart) return undefined;
  if (mode === 'date') {
    if (retirementDate === '' || retirementDate > startDate) return undefined;
    return (
      `This income ends when you retire on ${formatPlannedDate(new Date(retirementDate))}, ` +
      `before it starts, so it never pays. ${DID_YOU_MEAN}`
    );
  }
  const startYear = new Date(startDate).getUTCFullYear();
  return `This income ends when you retire. In futures that retire before ${startYear}, it never pays. ${DID_YOU_MEAN}`;
};
