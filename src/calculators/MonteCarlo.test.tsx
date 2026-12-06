import run, { alreadyRetiredDate, parseConfidence, parseJobs, parseLifeEvents, parsePlanInputs, parseRetirementMode } from './MonteCarlo';

const jobsFormData = (
  jobs: Array<{ income: string; adjustForInflation: boolean; atRetirement?: string }>
) => {
  const formData = new FormData();
  jobs.forEach((job, index) => {
    formData.append('jobs[][name]', `Job ${index}`);
    formData.append('jobs[][postTaxAnnualIncome]', job.income);
    // Mirrors the browser: unchecked checkboxes are omitted from FormData,
    // and checked ones submit their value (the row index).
    if (job.adjustForInflation) {
      formData.append('jobs[][adjustForInflation]', String(index));
    }
    formData.append('jobs[][startDate]', '');
    formData.append('jobs[][endDate]', '');
    if (job.atRetirement !== undefined) {
      formData.append('jobs[][atRetirement]', job.atRetirement);
    }
  });
  return formData;
};

describe('parseJobs', () => {
  test('keeps each inflation toggle on its own job when an earlier one is off', () => {
    const jobs = parseJobs(
      jobsFormData([
        { income: '100000', adjustForInflation: false },
        { income: '120000', adjustForInflation: true },
      ])
    );

    expect(jobs.map((job) => job.adjustForInflation)).toEqual([false, true]);
    expect(jobs.map((job) => job.postTaxAnnualIncome)).toEqual([100000, 120000]);
  });

  test('handles all toggles on and all toggles off', () => {
    const allOn = parseJobs(
      jobsFormData([
        { income: '1', adjustForInflation: true },
        { income: '2', adjustForInflation: true },
      ])
    );
    const allOff = parseJobs(
      jobsFormData([
        { income: '1', adjustForInflation: false },
        { income: '2', adjustForInflation: false },
      ])
    );

    expect(allOn.map((job) => job.adjustForInflation)).toEqual([true, true]);
    expect(allOff.map((job) => job.adjustForInflation)).toEqual([false, false]);
  });

  test('reads each income source\'s "At retirement" option', () => {
    const jobs = parseJobs(
      jobsFormData([
        { income: '95000', adjustForInflation: true, atRetirement: 'stops' },
        { income: '30000', adjustForInflation: true, atRetirement: 'unaffected' },
      ])
    );

    expect(jobs.map((job) => job.atRetirement)).toEqual(['stops', 'unaffected']);
  });
});

describe('parseLifeEvents', () => {
  test('keeps each "At retirement" switch on its own life event', () => {
    const formData = new FormData();
    ['House', 'Insurance'].forEach((name) => {
      formData.append('life_events[][name]', name);
      formData.append('life_events[][balanceChange]', '-1000');
      formData.append('life_events[][monthlyExpensesChange]', '0');
      formData.append('life_events[][date]', '');
    });
    formData.append('life_events[][atRetirement]', '1');

    expect(parseLifeEvents(formData).map((event) => event.atRetirement)).toEqual([false, true]);
    expect(parseLifeEvents(formData).map((event) => event.balanceChange)).toEqual([-1000, -1000]);
  });
});

describe('retirement settings', () => {
  test('anything but "date" or "retired" means retiring when ready', () => {
    expect(parseRetirementMode('date')).toBe('date');
    expect(parseRetirementMode('retired')).toBe('retired');
    expect(parseRetirementMode('ready')).toBe('ready');
    expect(parseRetirementMode(null)).toBe('ready');
  });

  test('confidence stays within the slider range', () => {
    expect(parseConfidence('80')).toBe(80);
    expect(parseConfidence('120')).toBe(99);
    expect(parseConfidence('10')).toBe(50);
    expect(parseConfidence('')).toBe(90);
    expect(parseConfidence(undefined)).toBe(90);
  });
});

// A whole plan as the form submits it: one job that stops at retirement
// and one that doesn't (like Social Security).
const planFormData = (retirement: Record<string, string>) => {
  const formData = new FormData();
  formData.append('startingBalance', '100000');
  formData.append('monthlyExpenses', '-4000');
  formData.append('endYear', String(new Date().getFullYear() + 6));
  Object.entries(retirement).forEach(([key, value]) => formData.append(`retirement[${key}]`, value));
  formData.append('retirement[confidence]', '90');
  [
    ['Job', '90000', 'stops', ''],
    ['Pension', '20000', 'unaffected', ''],
  ].forEach(([name, income, atRetirement, endDate], index) => {
    formData.append('jobs[][name]', name);
    formData.append('jobs[][postTaxAnnualIncome]', income);
    formData.append('jobs[][adjustForInflation]', String(index));
    formData.append('jobs[][startDate]', '');
    formData.append('jobs[][endDate]', endDate);
    formData.append('jobs[][atRetirement]', atRetirement);
  });
  formData.append('inflation[averageAnnualReturnPercentage]', '3');
  formData.append('inflation[standardDeviationPercentage]', '1');
  formData.append('asset_classes[][name]', 'Stocks');
  formData.append('asset_classes[][averageAnnualReturnPercentage]', '7');
  formData.append('asset_classes[][standardDeviationPercentage]', '15');
  formData.append('asset_classes[][allocationPercentage]', '100');
  return formData;
};

describe('parsePlanInputs', () => {
  const startYear = new Date().getFullYear() + 1;

  test('already retired is a fixed date on the last day before the plan starts', () => {
    const plan = parsePlanInputs(planFormData({ mode: 'retired' }));

    expect(plan.mode).toBe('date');
    expect(plan.plannedRetirement).toEqual(alreadyRetiredDate(startYear));
    expect(plan.plannedRetirement).toEqual(new Date(`${startYear - 1}-12-31`));
  });

  test('"No later than" ends the income that stops at retirement by that date', () => {
    const plan = parsePlanInputs(planFormData({ mode: 'ready', noLaterThan: '2045-03-01' }));

    expect(plan.mode).toBe('ready');
    expect(plan.noLaterThan).toEqual(new Date('2045-03-01'));
    expect(plan.jobs.map((job) => job.endDate)).toEqual([new Date('2045-03-01'), undefined]);
  });

  test('"No later than" is ignored unless the plan retires when ready', () => {
    const onDate = parsePlanInputs(planFormData({ mode: 'date', date: '2050-01-01', noLaterThan: '2045-03-01' }));
    const retired = parsePlanInputs(planFormData({ mode: 'retired', noLaterThan: '2045-03-01' }));

    [onDate, retired].forEach((plan) => {
      expect(plan.noLaterThan).toBeUndefined();
      expect(plan.jobs.map((job) => job.endDate)).toEqual([undefined, undefined]);
    });
  });

  test('a blank "No later than" changes nothing', () => {
    const plan = parsePlanInputs(planFormData({ mode: 'ready', noLaterThan: '' }));

    expect(plan.noLaterThan).toBeUndefined();
    expect(plan.jobs.map((job) => job.endDate)).toEqual([undefined, undefined]);
  });
});

describe('run', () => {
  test('a fixed-date plan without a date retires when ready instead', async () => {
    const response = await run(planFormData({ mode: 'date', date: '' }));

    expect(response.mode).toBe('ready');
    expect(response.readyLine?.plannedRetirement).toBeUndefined();
  });
});
