import { MonteCarloSettings, SavedSettings, hasKnownSettingsVersion, migrateSettings, withMilestoneDates } from './Settings';

const job = (fields: Record<string, unknown>) => ({
  name: '',
  postTaxAnnualIncome: '0',
  adjustForInflation: true,
  startDate: '',
  endDate: '',
  ...fields,
});
const settingsWith = (jobs: object[], extra: object = {}) =>
  ({
    startingBalance: '100000',
    monthlyExpenses: '-4000',
    endYear: '2100',
    jobs,
    life_events: [],
    inflation: { averageAnnualReturnPercentage: '2.9', standardDeviationPercentage: '1.1' },
    asset_classes: [],
    ...extra,
  } as unknown as SavedSettings);
const version1 = (jobs: object[], extra: object = {}) =>
  settingsWith(jobs, { retirement: { mode: 'ready', confidence: '85', date: '' }, ...extra });

describe('migrateSettings', () => {
  test('leaves version 2 files alone, but for adding milestones to those saved before them', () => {
    const current = settingsWith(
      [{ name: '', postTaxAnnualIncome: '90000', adjustForInflation: true, startDate: '', end: { kind: 'never' } }],
      { version: 2, retirement: { mode: 'retired', confidence: '85', date: '', noLaterThan: '' } }
    );
    expect(migrateSettings(current)).toEqual({ ...current, milestones: [] });

    const withMilestones = { ...current, milestones: [{ id: 'm1', name: 'Alex retires', date: '2040-07-01' }] };
    expect(migrateSettings(withMilestones)).toEqual(withMilestones);
  });

  test("doesn't throw on an edited file with a row that has no end or date", () => {
    const file = settingsWith([{ name: 'A', postTaxAnnualIncome: '1', adjustForInflation: true, startDate: '' }], {
      version: 2,
      retirement: { mode: 'ready', confidence: '85', date: '', noLaterThan: '' },
      life_events: [{ name: 'B', balanceChange: '0', monthlyExpensesChange: '0' }],
    });
    expect(() => withMilestoneDates(file)).not.toThrow();
  });

  test('keeps rows on a milestone the file has, and gives a blank date to rows on one it lacks', () => {
    const onMilestone = (id: string) => ({ kind: 'milestone', id });
    const file = settingsWith(
      [
        { name: 'A', postTaxAnnualIncome: '1', adjustForInflation: true, startDate: '', end: onMilestone('m1') },
        { name: 'B', postTaxAnnualIncome: '1', adjustForInflation: true, startDate: '', end: onMilestone('gone') },
      ],
      {
        version: 2,
        retirement: { mode: 'ready', confidence: '85', date: '', noLaterThan: '' },
        milestones: [{ id: 'm1', name: 'Kids start college', date: '2035-09-01' }],
        life_events: [
          { name: 'C', balanceChange: '0', monthlyExpensesChange: '0', on: onMilestone('m1') },
          { name: 'D', balanceChange: '0', monthlyExpensesChange: '0', on: onMilestone('gone') },
        ],
      }
    );
    const migrated = migrateSettings(file);
    expect(migrated.jobs.map((row) => row.end)).toEqual([onMilestone('m1'), { kind: 'date', date: '' }]);
    expect(migrated.life_events.map((row) => row.on)).toEqual([onMilestone('m1'), { kind: 'date', date: '' }]);
  });

  test('knows version 2 and version 1 (no version) only', () => {
    expect(hasKnownSettingsVersion({ version: 2 })).toBe(true);
    expect(hasKnownSettingsVersion({})).toBe(true);
    expect(hasKnownSettingsVersion({ version: 3 })).toBe(false);
    expect(hasKnownSettingsVersion({ version: '2' })).toBe(false);
  });

  test('refuses a version it does not know', () => {
    expect(() => migrateSettings(settingsWith([], { version: 3 }))).toThrow('Unknown settings version: 3');
    expect(() => migrateSettings(settingsWith([], { version: '2' }))).toThrow('Unknown settings version: "2"');
  });

  describe('version 1 to version 2', () => {
    test('income type and end date become when the income ends', () => {
      const migrated = migrateSettings(version1([
        job({ name: 'Salary', atRetirement: 'stops' }),
        job({ name: 'Old job', atRetirement: 'stops', endDate: '2031-07-01' }),
        job({ name: 'Social Security', atRetirement: 'unaffected', startDate: '2052-03-01' }),
        job({ name: 'Rent', atRetirement: 'unaffected', endDate: '2040-01-01' }),
      ]));

      expect(migrated.version).toBe(2);
      expect(migrated.jobs).toEqual([
        { name: 'Salary', postTaxAnnualIncome: '0', adjustForInflation: true, startDate: '', end: { kind: 'retirement', date: '' } },
        { name: 'Old job', postTaxAnnualIncome: '0', adjustForInflation: true, startDate: '', end: { kind: 'retirement', date: '2031-07-01' } },
        { name: 'Social Security', postTaxAnnualIncome: '0', adjustForInflation: true, startDate: '2052-03-01', end: { kind: 'never' } },
        { name: 'Rent', postTaxAnnualIncome: '0', adjustForInflation: true, startDate: '', end: { kind: 'date', date: '2040-01-01' } },
      ]);
    });

    test('the "At retirement" switch becomes a life event date of Retirement', () => {
      const migrated = migrateSettings(version1([], {
        life_events: [
          { name: 'Sell house', date: '', balanceChange: '300000', monthlyExpensesChange: '1500', atRetirement: true },
          { name: 'College', date: '2035-09-01', balanceChange: '-80000', monthlyExpensesChange: '0', atRetirement: false },
          // Saved before the switch existed.
          { name: 'Car', date: '2030-01-01', balanceChange: '-30000', monthlyExpensesChange: '0' },
        ],
      }));

      expect(migrated.life_events).toEqual([
        { name: 'Sell house', balanceChange: '300000', monthlyExpensesChange: '1500', on: { kind: 'retirement' } },
        { name: 'College', balanceChange: '-80000', monthlyExpensesChange: '0', on: { kind: 'date', date: '2035-09-01' } },
        { name: 'Car', balanceChange: '-30000', monthlyExpensesChange: '0', on: { kind: 'date', date: '2030-01-01' } },
      ]);
    });

    test('the retirement setting gets a blank "No later than", and a past date stays a date', () => {
      expect(migrateSettings(version1([])).retirement).toEqual({
        mode: 'ready', confidence: '85', date: '', noLaterThan: '',
      });
      // Version 1 had no "Already retired"; a date before the plan starts
      // gives the same results.
      expect(
        migrateSettings(version1([], { retirement: { mode: 'date', confidence: '90', date: '2001-01-01' } })).retirement
      ).toEqual({ mode: 'date', confidence: '90', date: '2001-01-01', noLaterThan: '' });
    });
  });

  describe('files from before income had a type', () => {
    test('rows with an end date are work income, rows without one other income', () => {
      const migrated = migrateSettings(settingsWith([
        job({ postTaxAnnualIncome: '90000', endDate: '2042-07-01' }),
        job({ postTaxAnnualIncome: '26000', startDate: '2058-01-01' }),
      ]));

      // The work income's end date is the retirement date, so it's cleared.
      expect(migrated.jobs.map((row) => row.end)).toEqual([{ kind: 'retirement', date: '' }, { kind: 'never' }]);
      expect(migrated.retirement).toEqual({ mode: 'date', confidence: '90', date: '2042-07-01', noLaterThan: '' });
    });

    test('a file where nothing ends retires when ready, with no work income to stop', () => {
      const migrated = migrateSettings(settingsWith([job({ postTaxAnnualIncome: '60000' })]));

      expect(migrated.jobs[0].end).toEqual({ kind: 'never' });
      expect(migrated.retirement.mode).toBe('ready');
    });
  });

  describe('files from before retirement was its own setting', () => {
    test('retire on the last work income end date, which is then cleared', () => {
      const migrated: MonteCarloSettings = migrateSettings(settingsWith([
        job({ postTaxAnnualIncome: '60000', endDate: '2031-07-01', atRetirement: 'stops' }), // job change
        job({ postTaxAnnualIncome: '80000', startDate: '2031-07-01', endDate: '2044-07-01', atRetirement: 'stops' }),
        job({ postTaxAnnualIncome: '20000', endDate: '2044-07-01', atRetirement: 'unaffected' }),
      ]));

      expect(migrated.retirement).toEqual({ mode: 'date', confidence: '90', date: '2044-07-01', noLaterThan: '' });
      expect(migrated.jobs.map((row) => row.end)).toEqual([
        { kind: 'retirement', date: '2031-07-01' },
        { kind: 'retirement', date: '' },
        { kind: 'date', date: '2044-07-01' },
      ]);
    });

    test('open-ended work income retires when ready', () => {
      const migrated = migrateSettings(settingsWith([job({ postTaxAnnualIncome: '60000', atRetirement: 'stops' })]));

      expect(migrated.retirement.mode).toBe('ready');
      expect(migrated.jobs[0].end).toEqual({ kind: 'retirement', date: '' });
    });
  });
});
