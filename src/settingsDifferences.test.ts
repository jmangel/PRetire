import { describeDifferences, sameSettings } from './settingsDifferences';
import type { MonteCarloSettings, SavedSettings } from './calculators/Settings';

const base: MonteCarloSettings = {
  version: 2,
  startingBalance: '1000000',
  monthlyExpenses: '-4000',
  endYear: '2100',
  retirement: { mode: 'ready', confidence: '90', date: '', noLaterThan: '' },
  milestones: [],
  jobs: [{ name: 'Job', postTaxAnnualIncome: '60000', adjustForInflation: true, startDate: '', end: { kind: 'retirement', date: '2040-01-01' } }],
  life_events: [{ name: '', balanceChange: '0', monthlyExpensesChange: '0', on: { kind: 'date', date: '' } }],
  inflation: { averageAnnualReturnPercentage: '2.5', standardDeviationPercentage: '1' },
  asset_classes: [{ name: 'Stocks', allocationPercentage: '100', averageAnnualReturnPercentage: '9.9', standardDeviationPercentage: '19.7' }],
};
const retiring = (retirement: Partial<MonteCarloSettings['retirement']>): MonteCarloSettings => ({
  ...base,
  retirement: { ...base.retirement, ...retirement },
});

describe('describeDifferences', () => {
  test('nothing differs', () => {
    expect(describeDifferences(base, { ...base })).toEqual([]);
  });

  test('money and years in words', () => {
    expect(describeDifferences({ ...base, startingBalance: '1400000', endYear: '2090' }, base)).toEqual([
      'Starting balance: $1,400,000 vs $1,000,000',
      'Ending year: 2090 vs 2100',
    ]);
  });

  test('rows by count, then by content, ignoring the blank row the form always has', () => {
    const twoJobs = { ...base, jobs: [...base.jobs, { ...base.jobs[0], name: 'Spouse' }] };
    expect(describeDifferences(twoJobs, base)).toEqual(['Income: 2 income sources vs 1 income source']);

    const raise = { ...base, jobs: [{ ...base.jobs[0], postTaxAnnualIncome: '70000' }] };
    expect(describeDifferences(raise, base)).toEqual(['Income: same number, different details']);

    const house: MonteCarloSettings = {
      ...base,
      life_events: [{ name: 'Buy house', balanceChange: '-200000', monthlyExpensesChange: '0', on: { kind: 'date', date: '2030-01-01' } }],
    };
    expect(describeDifferences(house, base)).toEqual(['Life events: 1 life event vs 0 life events']);
  });

  test('a life event with only a date counts, and so does a change to its date', () => {
    const datedOnly: MonteCarloSettings = {
      ...base,
      life_events: [{ name: '', balanceChange: '0', monthlyExpensesChange: '0', on: { kind: 'date', date: '2030-01-01' } }],
    };
    expect(describeDifferences(datedOnly, base)).toEqual(['Life events: 1 life event vs 0 life events']);

    const house = (on: MonteCarloSettings['life_events'][number]['on']): MonteCarloSettings => ({
      ...base,
      life_events: [{ name: 'Buy house', balanceChange: '-200000', monthlyExpensesChange: '0', on }],
    });
    expect(describeDifferences(house({ kind: 'retirement' }), house({ kind: 'date', date: '2030-01-01' }))).toEqual([
      'Life events: same number, different details',
    ]);
  });

  test('when income ends', () => {
    const never: MonteCarloSettings = { ...base, jobs: [{ ...base.jobs[0], end: { kind: 'never' } }] };
    expect(describeDifferences(never, base)).toEqual(['Income: same number, different details']);
  });

  test('when you retire, "No later than" and the desired success rate', () => {
    const onDate = retiring({ mode: 'date', confidence: '85', date: '2045-01-01' });
    expect(describeDifferences(onDate, base)).toEqual([
      'Retire: on 2045-01-01 vs when ready',
      'Desired success rate: 85% vs 90%',
    ]);
    expect(describeDifferences(retiring({ mode: 'retired' }), base)).toEqual(['Retire: already retired vs when ready']);

    expect(describeDifferences(retiring({ noLaterThan: '2045-03-01' }), base)).toEqual([
      'No later than: 2045-03-01 vs none',
    ]);
    // It only applies when retiring when ready.
    expect(
      describeDifferences(retiring({ mode: 'retired', noLaterThan: '2045-03-01' }), retiring({ mode: 'retired' }))
    ).toEqual([]);
  });

  test('compares a scenario saved by an older version after bringing it up to date', () => {
    const version1 = {
      ...base,
      version: undefined,
      retirement: { mode: 'ready', confidence: '90', date: '' },
      jobs: [{ name: 'Job', postTaxAnnualIncome: '60000', adjustForInflation: true, startDate: '', endDate: '2040-01-01', atRetirement: 'stops' }],
      life_events: [{ name: '', date: '', balanceChange: '0', monthlyExpensesChange: '0', atRetirement: false }],
    } as unknown as SavedSettings;
    expect(describeDifferences(version1, base)).toEqual([]);
    expect(describeDifferences(base, version1)).toEqual([]);
  });

  test('named milestones: rows compare by the date they get, milestones by name and date', () => {
    const onMilestone = (name: string, date: string): MonteCarloSettings => ({
      ...base,
      milestones: [{ id: 'm1', name, date }],
      jobs: [{ ...base.jobs[0], end: { kind: 'milestone', id: 'm1' } }],
    });
    const onDate = { ...base, jobs: [{ ...base.jobs[0], end: { kind: 'date' as const, date: '2040-07-01' } }] };
    expect(describeDifferences(onMilestone('Alex retires', '2040-07-01'), onDate)).toEqual([
      'Milestones: 1 milestone vs 0 milestones',
    ]);
    expect(describeDifferences(onMilestone('Alex retires', '2040-07-01'), onMilestone('Alex retires', '2041-07-01'))).toEqual([
      'Milestones: same number, different details',
      'Income: same number, different details',
    ]);
    expect(describeDifferences(onMilestone('Alex retires', '2040-07-01'), onMilestone('Renamed', '2040-07-01'))).toEqual([
      'Milestones: same number, different details',
    ]);
  });

  test('inflation and allocation', () => {
    const changed = {
      ...base,
      inflation: { averageAnnualReturnPercentage: '3', standardDeviationPercentage: '1' },
      asset_classes: [{ ...base.asset_classes[0], allocationPercentage: '60' }],
    };
    expect(describeDifferences(changed, base)).toEqual([
      'Asset allocation: same number, different details',
      'Inflation: 3% ± 1% vs 2.5% ± 1%',
    ]);
  });
});

describe('sameSettings', () => {
  test('the same settings, with keys in another order', () => {
    const reordered = Object.fromEntries(Object.entries(base).reverse()) as unknown as MonteCarloSettings;
    expect(sameSettings(base, reordered)).toBe(true);
  });

  test('a switch saved as "on" is the same as true', () => {
    const withText = { ...base, jobs: [{ ...base.jobs[0], adjustForInflation: 'on' }] } as unknown as SavedSettings;
    expect(sameSettings(base, withText)).toBe(true);
  });

  test('sees changes that describeDifferences leaves out', () => {
    const onMilestone: MonteCarloSettings = {
      ...base,
      milestones: [{ id: 'm1', name: 'Alex retires', date: '2040-01-01' }],
      jobs: [{ ...base.jobs[0], end: { kind: 'milestone', id: 'm1' } }],
    };
    const onDate: MonteCarloSettings = { ...onMilestone, jobs: [{ ...base.jobs[0], end: { kind: 'date', date: '2040-01-01' } }] };
    const hiddenDate = retiring({ date: '2040-01-01' });
    const spaces = { ...base, startingBalance: ' 1000000 ' };
    const changes: Array<[MonteCarloSettings, MonteCarloSettings]> = [[onMilestone, onDate], [base, hiddenDate], [base, spaces]];
    changes.forEach(([a, b]) => {
      expect(describeDifferences(a, b)).toEqual([]);
      expect(sameSettings(a, b)).toBe(false);
    });
  });
});
