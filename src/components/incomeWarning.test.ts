import { incomeNeverPaysWarning } from './incomeWarning';

const retirement = { kind: 'retirement' as const, date: '', sooner: false };
const warn = (fields: Partial<Parameters<typeof incomeNeverPaysWarning>[0]>) =>
  incomeNeverPaysWarning({
    income: '20000',
    startDate: '2052-03-01',
    end: retirement,
    mode: 'ready',
    retirementDate: '',
    planStart: '2027-01-01',
    ...fields,
  });

describe('incomeNeverPaysWarning', () => {
  test('when ready: income that starts later and ends at Retirement may never pay', () => {
    expect(warn({})).toBe(
      'This income ends when you retire. In futures that retire before 2052, it never pays. Did you mean "Doesn\'t end"?'
    );
    // Also with an "or on a date if sooner" date.
    expect(warn({ end: { kind: 'retirement', date: '2060-01-01', sooner: true } })).toMatch(/before 2052/);
  });

  test('no warning for income that has started, or that does not end at Retirement', () => {
    expect(warn({ startDate: '' })).toBeUndefined();
    expect(warn({ startDate: '2027-01-01' })).toBeUndefined();
    // No future retires before Jan 1 of the plan's second year, so income
    // that starts in its first year always pays for a while.
    expect(warn({ startDate: '2027-06-01' })).toBeUndefined();
    expect(warn({ startDate: '2027-12-31' })).toBeUndefined();
    expect(warn({ startDate: '2028-01-01' })).toMatch(/before 2028/);
    expect(warn({ startDate: '2020-05-01' })).toBeUndefined();
    expect(warn({ end: { kind: 'never', date: '' } })).toBeUndefined();
    expect(warn({ income: '' })).toBeUndefined();
    expect(warn({ income: '0' })).toBeUndefined();
    expect(warn({ end: { kind: 'date', date: '2060-01-01' } })).toBeUndefined();
  });

  test('on a date: only when that date is not after the start', () => {
    expect(warn({ mode: 'date', retirementDate: '2045-06-30' })).toBe(
      'This income ends when you retire on June 30, 2045, before it starts, so it never pays. Did you mean "Doesn\'t end"?'
    );
    expect(warn({ mode: 'date', retirementDate: '2052-03-01' })).toMatch(/never pays/);
    expect(warn({ mode: 'date', retirementDate: '2055-01-01' })).toBeUndefined();
    expect(warn({ mode: 'date', retirementDate: '' })).toBeUndefined();
    // A date before the plan starts: already retired, so it never pays.
    expect(warn({ mode: 'date', retirementDate: '2025-06-30', startDate: '' })).toBe(
      'This income ends when you retire on June 30, 2025, by the time the plan starts, so it never pays. Did you mean "Doesn\'t end"?'
    );
    // Retiring on the plan's first day: that's the first day without it.
    expect(warn({ mode: 'date', retirementDate: '2027-01-01', startDate: '' })).toMatch(/by the time the plan starts/);
    expect(warn({ mode: 'date', retirementDate: '2027-01-02', startDate: '' })).toBeUndefined();
  });

  test('when ready with "No later than": never pays when that date is not after the start', () => {
    expect(warn({ noLaterThan: '2045-06-30' })).toBe(
      'This income ends by your "No later than" date, June 30, 2045, before it starts, so it never pays. Did you mean "Doesn\'t end"?'
    );
    // Also for income that starts in the plan's first year, or on that date.
    expect(warn({ startDate: '2027-06-01', noLaterThan: '2027-03-01' })).toMatch(/before it starts, so it never pays/);
    expect(warn({ noLaterThan: '2052-03-01' })).toMatch(/before it starts, so it never pays/);
    // By the plan start, it never pays even if it has started.
    expect(warn({ startDate: '', noLaterThan: '2027-01-01' })).toBe(
      'This income ends by your "No later than" date, January 1, 2027, by the time the plan starts, so it never pays. Did you mean "Doesn\'t end"?'
    );
    // A later date: only futures that retire early never get it.
    expect(warn({ noLaterThan: '2052-03-02' })).toMatch(/In futures that retire before 2052/);
    expect(warn({ startDate: '2027-06-01', noLaterThan: '2027-06-02' })).toBeUndefined();
    expect(warn({ startDate: '', noLaterThan: '2027-01-02' })).toBeUndefined();
    // Only when ready, and only for income that ends at Retirement.
    expect(warn({ mode: 'date', retirementDate: '2060-01-01', noLaterThan: '2045-06-30' })).toBeUndefined();
    expect(warn({ end: { kind: 'never', date: '', sooner: false }, noLaterThan: '2045-06-30' })).toBeUndefined();
  });

  test('already retired: any income that ends at Retirement never pays', () => {
    expect(warn({ mode: 'retired', startDate: '' })).toBe(
      'You\'re already retired, so income that ends at Retirement never pays. Did you mean "Doesn\'t end"?'
    );
    expect(warn({ mode: 'retired', end: { kind: 'never', date: '' } })).toBeUndefined();
    // Not on the blank row the form always shows.
    expect(warn({ mode: 'retired', startDate: '', income: '' })).toBeUndefined();
  });
});
