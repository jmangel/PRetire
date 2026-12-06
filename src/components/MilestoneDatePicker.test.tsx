/* eslint-disable testing-library/no-container, testing-library/no-node-access --
   These tests check what the picker submits, which is keyed by each field's
   name attribute, so they read the form data. */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MilestoneDatePicker, { MilestoneDate, MilestoneDateKind } from './MilestoneDatePicker';

const INCOME_KINDS: MilestoneDateKind[] = ['retirement', 'date', 'never'];
const names = { kind: 'jobs[][endKind]', date: 'jobs[][endDate]', sooner: 'jobs[][endsSooner]' };

const renderPicker = (initial: MilestoneDate, { kinds = INCOME_KINDS, withSooner = true, index = 0 } = {}) => {
  const Picker = () => {
    const [value, setValue] = useState(initial);
    return (
      <MilestoneDatePicker
        id="picker"
        label="Ends"
        names={withSooner ? names : { kind: names.kind, date: names.date }}
        index={index}
        kinds={kinds}
        value={value}
        onChange={setValue}
      />
    );
  };
  const { container } = render(
    <form>
      <Picker />
    </form>
  );
  const submitted = () => {
    const data = new FormData(container.querySelector('form') as HTMLFormElement);
    return { kind: data.getAll(names.kind), date: data.getAll(names.date), sooner: data.getAll(names.sooner) };
  };
  const select = () => screen.getByLabelText('Ends') as HTMLSelectElement;
  const optionTexts = () => Array.from(select().options).map((option) => option.text);
  return { submitted, select, optionTexts };
};

describe('MilestoneDatePicker', () => {
  test('offers Retirement, a date, or no end, and shows a picked date instead of the option name', () => {
    const { optionTexts, select } = renderPicker({ kind: 'retirement', date: '' });
    expect(optionTexts()).toEqual(['Retirement', 'Pick a date…', "Doesn't end"]);

    fireEvent.change(select(), { target: { value: 'date' } });
    fireEvent.change(screen.getByLabelText('Ends: date'), { target: { value: '2040-06-01' } });

    expect(optionTexts()).toEqual(['Retirement', 'June 1, 2040', "Doesn't end"]);
  });

  test('submits one kind and one date on every choice, so rows zip by position', () => {
    const { submitted, select } = renderPicker({ kind: 'date', date: '2040-06-01' });
    expect(submitted()).toEqual({ kind: ['date'], date: ['2040-06-01'], sooner: [] });

    fireEvent.change(select(), { target: { value: 'never' } });
    expect(submitted()).toEqual({ kind: ['never'], date: ['2040-06-01'], sooner: [] });

    fireEvent.change(select(), { target: { value: 'retirement' } });
    expect(submitted()).toEqual({ kind: ['retirement'], date: ['2040-06-01'], sooner: [] });
  });

  test('with Retirement, the earlier date can only be edited once "if sooner" is checked', () => {
    const { submitted } = renderPicker({ kind: 'retirement', date: '' }, { index: 3 });
    const earlier = screen.getByLabelText('Ends: earlier date') as HTMLInputElement;
    expect(earlier.readOnly).toBe(true);

    fireEvent.click(screen.getByLabelText('Or on a date if sooner'));
    expect(earlier.readOnly).toBe(false);
    fireEvent.change(earlier, { target: { value: '2040-06-01' } });

    // The box submits its row index, like the other per-row switches.
    expect(submitted()).toEqual({ kind: ['retirement'], date: ['2040-06-01'], sooner: ['3'] });
  });

  test('without a sooner field (life events), Retirement has no earlier date', () => {
    const { submitted, optionTexts } = renderPicker(
      { kind: 'retirement', date: '' },
      { kinds: ['retirement', 'date'], withSooner: false }
    );

    expect(optionTexts()).toEqual(['Retirement', 'Pick a date…']);
    expect(screen.queryByLabelText('Or on a date if sooner')).toBeNull();
    expect(submitted()).toEqual({ kind: ['retirement'], date: [''], sooner: [] });
  });
});
