import fs from 'fs';
import path from 'path';
import { MonteCarloSettings, SavedSettings, hasKnownSettingsVersion, migrateSettings, settingsProblem, switchOn, withMilestoneDates } from './Settings';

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

  describe('switches saved as text', () => {
    test('empty, "false", "off", "no" and "0" mean off; other text means on', () => {
      expect([true, 'on', 'true', 'TRUE', 'yes', '1'].map(switchOn)).toEqual([true, true, true, true, true, true]);
      expect([false, '', 'false', ' False ', 'off', 'no', '0', undefined, null].map(switchOn)).toEqual(
        [false, false, false, false, false, false, false, false, false]
      );
    });

    test('an income\'s "Adjust for inflation" text becomes true or false, in any version', () => {
      const version2 = settingsWith(
        [
          { name: 'A', postTaxAnnualIncome: '1', adjustForInflation: 'false', startDate: '', end: { kind: 'never' } },
          { name: 'B', postTaxAnnualIncome: '1', adjustForInflation: 'on', startDate: '', end: { kind: 'never' } },
        ],
        { version: 2, retirement: { mode: 'ready', confidence: '85', date: '', noLaterThan: '' } }
      );
      expect(migrateSettings(version2).jobs.map((row) => row.adjustForInflation)).toEqual([false, true]);

      const old = version1([
        job({ adjustForInflation: 'false', atRetirement: 'unaffected' }),
        job({ adjustForInflation: '', atRetirement: 'unaffected' }),
        job({ adjustForInflation: 'on', atRetirement: 'unaffected' }),
      ]);
      expect(migrateSettings(old).jobs.map((row) => row.adjustForInflation)).toEqual([false, false, true]);
    });

    test('a version 1 life event\'s "At retirement" text "false" keeps its date', () => {
      const migrated = migrateSettings(version1([], {
        life_events: [
          { name: 'A', date: '2035-09-01', balanceChange: '0', monthlyExpensesChange: '0', atRetirement: 'false' },
          { name: 'B', date: '', balanceChange: '0', monthlyExpensesChange: '0', atRetirement: 'on' },
        ],
      }));
      expect(migrated.life_events.map((row) => row.on)).toEqual([{ kind: 'date', date: '2035-09-01' }, { kind: 'retirement' }]);
    });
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

describe('settingsProblem', () => {
  const current = (extra: object = {}) =>
    migrateSettings(version1([job({ name: 'Work', endDate: '', atRetirement: 'stops' })], {
      life_events: [{ name: 'House', date: '2030-01-01', balanceChange: '-1', monthlyExpensesChange: '0' }],
      asset_classes: [{ name: 'Stocks', allocationPercentage: '100', averageAnnualReturnPercentage: '9', standardDeviationPercentage: '18' }],
    })) as any;
  const withJob = (fields: object) => { const s = current(); return { ...s, jobs: [{ ...s.jobs[0], ...fields }] }; };
  const withEvent = (fields: object) => { const s = current(); return { ...s, life_events: [{ ...s.life_events[0], ...fields }] }; };

  test('every settings file in the golden scenarios passes', () => {
    const folder = path.join(__dirname, 'golden', 'scenarios');
    const problems = fs.readdirSync(folder).map((file) => [file, settingsProblem(JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')))]);
    expect(problems.filter(([, problem]) => problem)).toEqual([]);
    expect(problems.length).toBeGreaterThan(0);
  });

  test('a current file passes, also with fields missing that older files lack', () => {
    expect(settingsProblem(current())).toBeNull();
    const { milestones, ...noMilestones } = current();
    expect(settingsProblem(noMilestones)).toBeNull();
    const { end, ...noEnd } = current().jobs[0];
    expect(settingsProblem({ ...current(), jobs: [noEnd] })).toBeNull();
    expect(settingsProblem({ ...current(), retirement: { mode: 'ready', confidence: '85', date: '' } })).toBeNull();
  });

  test('a version 1 file passes, with or without retirement', () => {
    expect(settingsProblem(version1([job({ atRetirement: 'stops' })]))).toBeNull();
    expect(settingsProblem(settingsWith([job({})]))).toBeNull();
  });

  test.each([
    ['not an object', [], 'it is not a settings file'],
    ['a newer version', { version: 3 }, 'it is from a newer version of PRetire'],
    ['a number where text belongs', { endYear: 2090 }, '"endYear" should be text'],
    ['version 2 without retirement', { retirement: undefined }, '"retirement" should be an object'],
    ['a bad retirement field', { retirement: { mode: 'ready', confidence: 85, date: '' } }, 'Retirement: "confidence" should be text'],
    ['jobs not a list', { jobs: {} }, 'Income should be a list'],
    ['an income that is null', { jobs: [null] }, 'Income 1: should be an object'],
    ['a milestone that is null', { milestones: [null] }, 'Milestone 1: should be an object'],
    ['a milestone without a name', { milestones: [{ id: 'a', date: '2030-01-01' }] }, 'Milestone 1: "name" is missing'],
    ['a milestone date as a number', { milestones: [{ id: 'a', name: 'x', date: 2030 }] }, 'Milestone 1: "date" should be text'],
    ['inflation missing', { inflation: undefined }, '"inflation" should be an object'],
    ['inflation without its return', { inflation: { standardDeviationPercentage: '1' } }, 'Inflation: "averageAnnualReturnPercentage" is missing'],
    ['an asset class field as an object', { asset_classes: [{ name: 'x', allocationPercentage: {} }] }, 'Asset class 1: "allocationPercentage" should be text'],
  ])('refuses %s', (_label, change, problem) => {
    expect(settingsProblem(Array.isArray(change) ? change : { ...current(), ...change })).toBe(problem);
  });

  test.each([
    ['an income amount as a number', { postTaxAnnualIncome: 50000 }, 'Income 1: "postTaxAnnualIncome" should be text'],
    ['a switch as a number', { adjustForInflation: 1 }, 'Income 1: "adjustForInflation" should be true or false'],
    ['an end that is null', { end: null }, 'Income 1: "end" should be one of: retirement, date, never, milestone'],
    ['an end of an unknown kind', { end: { kind: 'someday' } }, 'Income 1: "end" should be one of: retirement, date, never, milestone'],
    ['an end date as a number', { end: { kind: 'date', date: 2030 } }, 'Income 1: "end.date" should be text'],
    ['a milestone end without an id', { end: { kind: 'milestone' } }, 'Income 1: "end.id" should be text'],
  ])('refuses %s', (_label, fields, problem) => {
    expect(settingsProblem(withJob(fields))).toBe(problem);
  });

  test.each([
    ['an "on" that is a string', { on: 'retirement' }, 'Life event 1: "on" should be one of: retirement, date, milestone'],
    ['a name as a number', { name: 3 }, 'Life event 1: "name" should be text'],
  ])('refuses a life event with %s', (_label, fields, problem) => {
    expect(settingsProblem(withEvent(fields))).toBe(problem);
  });

  test('checks version 1 items by their own fields', () => {
    expect(settingsProblem(settingsWith([job({ endDate: 2030 })]))).toBe('Income 1: "endDate" should be text');
    expect(settingsProblem(settingsWith([], { life_events: [null] }))).toBe('Life event 1: should be an object');
    expect(settingsProblem(settingsWith([], { life_events: [{ name: 'x', date: '', atRetirement: 'yes' }] }))).toBeNull();
    expect(settingsProblem(settingsWith([], { life_events: [{ name: 'x', date: '', atRetirement: 1 }] }))).toBe(
      'Life event 1: "atRetirement" should be true or false'
    );
  });
});

