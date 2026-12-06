import run, { alreadyRetiredDate, incomeEnd, parseChartMilestones, parseConfidence, parseJobs, parseLifeEvents, parsePlanInputs, parseRetirementMode } from './MonteCarlo';

const jobsFormData = (
  jobs: Array<{ income: string; adjustForInflation: boolean; endKind?: string; endDate?: string; endsSooner?: boolean }>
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
    if (job.endKind !== undefined) formData.append('jobs[][endKind]', job.endKind);
    formData.append('jobs[][endDate]', job.endDate ?? '');
    // Like the inflation switch, the "if sooner" box submits its row index.
    if (job.endsSooner) formData.append('jobs[][endsSooner]', String(index));
  });
  return formData;
};

describe('parseChartMilestones', () => {
  test('reads each named milestone that has a date, as its year', () => {
    const formData = new FormData();
    [['Kids start college', '2035-09-01'], ['No date yet', ''], ['Bad date', 'abc'], ['', '2040-01-01']].forEach(([name, date]) => {
      formData.append('milestones[][name]', name);
      formData.append('milestones[][date]', date);
    });
    expect(parseChartMilestones(formData)).toEqual([
      { name: 'Kids start college', date: '2035-09-01', year: 2035 },
      { name: '', date: '2040-01-01', year: 2040 },
    ]);
    expect(parseChartMilestones(new FormData())).toEqual([]);
  });
});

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

  test('reads when each income source ends as an income type and an end date', () => {
    const jobs = parseJobs(
      jobsFormData([
        { income: '1', adjustForInflation: true, endKind: 'retirement', endDate: '2040-06-01' },
        { income: '2', adjustForInflation: true, endKind: 'retirement', endDate: '2040-06-01', endsSooner: true },
        { income: '3', adjustForInflation: true, endKind: 'date', endDate: '2040-06-01' },
        { income: '4', adjustForInflation: true, endKind: 'never', endDate: '2040-06-01' },
      ])
    );

    expect(jobs.map((job) => job.atRetirement)).toEqual(['stops', 'stops', 'unaffected', 'unaffected']);
    // The date counts only with "if sooner" checked, or as the end itself.
    expect(jobs.map((job) => job.endDate)).toEqual([
      undefined, new Date('2040-06-01'), new Date('2040-06-01'), undefined,
    ]);
  });

  test('"if sooner" with no date ends the income at Retirement only', () => {
    const [job] = parseJobs(
      jobsFormData([{ income: '1', adjustForInflation: true, endKind: 'retirement', endDate: '', endsSooner: true }])
    );

    expect(job.atRetirement).toBe('stops');
    expect(job.endDate).toBeUndefined();
  });

  test('income with no end submitted ends at Retirement, like new rows', () => {
    expect(parseJobs(jobsFormData([{ income: '1', adjustForInflation: true }]))[0].atRetirement).toBe('stops');
  });
});

describe('incomeEnd', () => {
  test('follows the table in the milestones plan', () => {
    expect(incomeEnd('retirement', '', false)).toEqual({ atRetirement: 'stops', endDate: '' });
    expect(incomeEnd('retirement', '2040-06-01', true)).toEqual({ atRetirement: 'stops', endDate: '2040-06-01' });
    expect(incomeEnd('date', '2040-06-01', false)).toEqual({ atRetirement: 'unaffected', endDate: '2040-06-01' });
    expect(incomeEnd('never', '2040-06-01', false)).toEqual({ atRetirement: 'unaffected', endDate: '' });
  });
});

describe('parseLifeEvents', () => {
  test('a life event dated Retirement happens at retirement, on its own row', () => {
    const formData = new FormData();
    [['House', 'date', '2030-01-01'], ['Insurance', 'retirement', '2030-01-01']].forEach(([name, kind, date]) => {
      formData.append('life_events[][name]', name);
      formData.append('life_events[][onKind]', kind);
      formData.append('life_events[][date]', date);
      formData.append('life_events[][balanceChange]', '-1000');
      formData.append('life_events[][monthlyExpensesChange]', '0');
    });

    const events = parseLifeEvents(formData);
    expect(events.map((event) => event.atRetirement)).toEqual([false, true]);
    expect(events.map((event) => event.date)).toEqual([new Date('2030-01-01'), undefined]);
    expect(events.map((event) => event.balanceChange)).toEqual([-1000, -1000]);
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
    ['Job', '90000', 'retirement'],
    ['Pension', '20000', 'never'],
  ].forEach(([name, income, endKind], index) => {
    formData.append('jobs[][name]', name);
    formData.append('jobs[][postTaxAnnualIncome]', income);
    formData.append('jobs[][adjustForInflation]', String(index));
    formData.append('jobs[][startDate]', '');
    formData.append('jobs[][endKind]', endKind);
    formData.append('jobs[][endDate]', '');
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

  test('"No later than" before the plan starts ends that income before the first year', () => {
    const plan = parsePlanInputs(planFormData({ mode: 'ready', noLaterThan: `${startYear - 2}-03-01` }));

    expect(plan.mode).toBe('ready');
    expect(plan.jobs.map((job) => job.endDate)).toEqual([new Date(`${startYear - 2}-03-01`), undefined]);
  });

  test('a blank "No later than" changes nothing', () => {
    const plan = parsePlanInputs(planFormData({ mode: 'ready', noLaterThan: '' }));

    expect(plan.noLaterThan).toBeUndefined();
    expect(plan.jobs.map((job) => job.endDate)).toEqual([undefined, undefined]);
  });
});

describe('run', () => {
  const startYearForRun = new Date().getFullYear() + 1;

  test('a fixed-date plan without a date retires when ready instead', async () => {
    const response = await run(planFormData({ mode: 'date', date: '' }));

    expect(response.mode).toBe('ready');
    expect(response.readyLine?.plannedRetirement).toBeUndefined();
  });

  test('returns the named milestones for the chart', async () => {
    const formData = planFormData({ mode: 'ready' });
    formData.append('milestones[][name]', 'Kids start college');
    formData.append('milestones[][date]', `${startYearForRun + 3}-09-01`);
    const response = await run(formData);

    expect(response.milestones).toEqual([
      { name: 'Kids start college', date: `${startYearForRun + 3}-09-01`, year: startYearForRun + 3 },
    ]);
  });

  test('"No later than" before the plan starts runs as already retired', async () => {
    const response = await run(planFormData({ mode: 'ready', noLaterThan: `${startYearForRun - 2}-03-01` }));

    // No work income is left, so there's no year to retire in: the results
    // show the success rate.
    expect(response.readyLine).toBeUndefined();
    expect(response.results.length).toBeGreaterThan(0);
  });
});
