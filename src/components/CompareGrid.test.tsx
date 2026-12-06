import { fireEvent, render, screen, within } from '@testing-library/react';
import CompareGrid, { GridScenario } from './CompareGrid';
import { TagFilters, emptyFilters, tagVocabulary } from '../scenarioTags';

const scenario = (
  id: string,
  dimensions: Record<string, string>,
  result?: { rate: number; short?: string; outOfDate?: { label: string; hint: string } }
): GridScenario => ({
  id,
  name: id,
  tags: { dimensions, labels: [] },
  ...(result
    ? { result: { short: result.short ?? `${Math.round(result.rate * 100)}% · 2040`, successRate: result.rate, outOfDate: result.outOfDate } }
    : {}),
});

const scenarios = [
  scenario('SB single', { Household: 'Single', Location: 'Santa Barbara' }, { rate: 0.88, short: '88% · 2041' }),
  // The best of these comes second, so the cell has to sort them.
  scenario('Austin married, house', { Household: 'Married', Location: 'Austin' }, { rate: 0.91, short: '91% · 2038' }),
  scenario('Austin married', { Household: 'Married', Location: 'Austin' }, { rate: 0.97, short: '97% · 2037' }),
  scenario('Austin single', { Household: 'Single', Location: 'Austin' }),
  scenario('Lisbon idea', { Location: 'Lisbon' }, { rate: 0.76, short: '76% · never' }),
];

const renderGrid = (shown = scenarios, filters: TagFilters = emptyFilters()) => {
  const onLoad = jest.fn();
  render(<CompareGrid scenarios={shown} vocabulary={tagVocabulary(shown)} filters={filters} onLoad={onLoad} />);
  return { onLoad };
};
const cell = (label: string) => screen.getByLabelText(label);
const headers = () => screen.getAllByRole('columnheader').map((th) => th.textContent);
const rowHeaders = () => screen.getAllByRole('rowheader').map((th) => th.textContent);

describe('CompareGrid', () => {
  test('starts with the first two dimensions, and "(none)" for scenarios without one', () => {
    renderGrid();
    expect(screen.getByLabelText('Rows')).toHaveValue('Household');
    expect(screen.getByLabelText('Columns')).toHaveValue('Location');
    expect(headers().slice(1)).toEqual(['Austin', 'Lisbon', 'Santa Barbara']);
    expect(rowHeaders()).toEqual(['Married', 'Single', '(none)']);
  });

  test('a cell with one scenario shows its result and name, and loads it', () => {
    const { onLoad } = renderGrid();
    const sb = cell('Household Single, Location Santa Barbara');
    expect(sb).toHaveTextContent('88% · 2041');
    expect(sb).toHaveTextContent('SB single');
    fireEvent.click(within(sb).getByRole('button', { name: 'Load SB single' }));
    expect(onLoad).toHaveBeenCalledWith('SB single');
  });

  test('a cell with several shows the best, the count and the range, and lists each', () => {
    const { onLoad } = renderGrid();
    const austin = cell('Household Married, Location Austin');
    expect(austin).toHaveTextContent('best 97% · 2037');
    expect(austin).toHaveTextContent('2 scenarios · 91–97%');
    const toggle = within(austin).getByRole('button', { name: 'Scenarios in Household Married, Location Austin' });
    fireEvent.click(toggle);
    // The list opens inside the cell.
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(austin).getByRole('button', { name: 'Load Austin married, house' }));
    expect(onLoad).toHaveBeenCalledWith('Austin married, house');
    fireEvent.click(toggle);
    expect(within(austin).queryByRole('button', { name: 'Load Austin married, house' })).toBeNull();
  });

  test('a scenario without results says "Not run" and offers Run', () => {
    const { onLoad } = renderGrid();
    const notRun = cell('Household Single, Location Austin');
    expect(notRun).toHaveTextContent('Not run');
    fireEvent.click(within(notRun).getByRole('button', { name: 'Run Austin single' }));
    expect(onLoad).toHaveBeenCalledWith('Austin single');
  });

  test('a cell with no scenario is empty', () => {
    renderGrid();
    expect(cell('Household Married, Location Lisbon')).toHaveTextContent(/^—$/);
  });

  test('out-of-date results stay visible, say why, and offer Run', () => {
    renderGrid([
      scenario('Old', { Household: 'Single', Location: 'Austin' }, {
        rate: 0.9,
        short: '90% · 2040',
        outOfDate: { label: 'From 2025', hint: 'Update the starting balance, then run it again.' },
      }),
    ]);
    const old = cell('Household Single, Location Austin');
    expect(old).toHaveTextContent('90% · 2040');
    expect(within(old).getByText('From 2025')).toHaveAttribute('title', 'Update the starting balance, then run it again.');
    expect(within(old).getByRole('button', { name: 'Run Old' })).toBeInTheDocument();
  });

  test('a cell counts the scenarios in it that have not run', () => {
    renderGrid([
      scenario('Ran', { Household: 'Single', Location: 'Austin' }, { rate: 0.9 }),
      scenario('Did not', { Household: 'Single', Location: 'Austin' }),
    ]);
    expect(cell('Household Single, Location Austin')).toHaveTextContent('2 scenarios · 1 not run');
  });

  test('a cell with several, some out of date, says so and lists which to run', () => {
    const { onLoad } = renderGrid([
      scenario('Fresh', { Household: 'Single', Location: 'Austin' }, { rate: 0.9 }),
      scenario('Stale', { Household: 'Single', Location: 'Austin' }, {
        rate: 0.8,
        outOfDate: { label: 'From 2025', hint: 'Update the starting balance, then run it again.' },
      }),
    ]);
    const both = cell('Household Single, Location Austin');
    expect(within(both).getByText('some out of date')).toBeInTheDocument();
    fireEvent.click(within(both).getByRole('button', { name: /^Scenarios in/ }));
    expect(screen.getByRole('button', { name: 'Load Fresh' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run Stale' }));
    expect(onLoad).toHaveBeenCalledWith('Stale');
  });

  test("leaves out a range whose ends round to the same percentage", () => {
    renderGrid([
      scenario('A', { Household: 'Single', Location: 'Austin' }, { rate: 0.912 }),
      scenario('B', { Household: 'Single', Location: 'Austin' }, { rate: 0.914 }),
    ]);
    expect(cell('Household Single, Location Austin')).toHaveTextContent(/best 91% · 2040 ?2 scenariosScenarios$/);
  });

  test('a filter on "(none)" shows only the "(none)" row', () => {
    // As in the library: the tags come from every scenario, the cells from those the filter keeps.
    render(
      <CompareGrid
        scenarios={scenarios.filter((s) => !s.tags?.dimensions.Household)}
        vocabulary={tagVocabulary(scenarios)}
        filters={{ dimensions: { Household: ['(none)'] }, labels: [] }}
        onLoad={jest.fn()}
      />
    );
    expect(rowHeaders()).toEqual(['(none)']);
    expect(cell('Household (none), Location Lisbon')).toHaveTextContent('76% · never');
  });

  test('a cell with several and none run says so', () => {
    renderGrid([
      scenario('One', { Household: 'Single', Location: 'Austin' }),
      scenario('Two', { Household: 'Single', Location: 'Austin' }),
    ]);
    expect(cell('Household Single, Location Austin')).toHaveTextContent(/^Not run2 scenarios/);
  });

  test('shades in five steps, by whole percentage', () => {
    const at = (rate: number) => scenario(`${rate}`, { Household: `${rate}`, Location: 'Austin' }, { rate });
    renderGrid([0.774, 0.775, 0.834, 0.835, 0.894, 0.895, 0.944, 0.945].map(at));
    const background = (rate: number) => cell(`Household ${rate}, Location Austin`).style.background;
    expect([0.774, 0.775, 0.834, 0.835, 0.894, 0.895, 0.944, 0.945].map(background)).toEqual([
      'rgb(231, 240, 254)', 'rgb(197, 218, 252)', 'rgb(197, 218, 252)', 'rgb(143, 184, 248)',
      'rgb(143, 184, 248)', 'rgb(61, 127, 230)', 'rgb(61, 127, 230)', 'rgb(11, 79, 196)',
    ]);
  });

  test('falls back to the first dimensions when a picked one goes away', () => {
    const onLoad = jest.fn();
    const { rerender } = render(
      <CompareGrid scenarios={scenarios} vocabulary={tagVocabulary(scenarios)} filters={emptyFilters()} onLoad={onLoad} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    expect(screen.getByLabelText('Rows')).toHaveValue('Location');
    // Every Location tag is edited away.
    const withoutLocation = scenarios.map((s) => ({ ...s, tags: { dimensions: { Household: s.tags!.dimensions.Household ?? 'Single' }, labels: [] } }));
    rerender(<CompareGrid scenarios={withoutLocation} vocabulary={tagVocabulary(withoutLocation)} filters={emptyFilters()} onLoad={onLoad} />);
    expect(screen.getByLabelText('Rows')).toHaveValue('Household');
    expect(screen.getByLabelText('Columns')).toHaveValue('');
  });

  test('shades a cell by its best success rate', () => {
    renderGrid();
    expect(cell('Household Married, Location Austin')).toHaveStyle({ background: '#0b4fc4' });
    expect(cell('Household Single, Location Santa Barbara')).toHaveStyle({ background: '#8fb8f8' });
    expect(cell('Household (none), Location Lisbon')).toHaveStyle({ background: '#e7f0fe' });
  });

  test('swaps rows and columns, or shows one column', () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    expect(screen.getByLabelText('Rows')).toHaveValue('Location');
    expect(rowHeaders()).toEqual(['Austin', 'Lisbon', 'Santa Barbara']);
    expect(cell('Location Austin, Household Married')).toHaveTextContent('best 97% · 2037');

    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: '' } });
    expect(headers().slice(1)).toEqual(['Results']);
    expect(cell('Location Austin')).toHaveTextContent('3 scenarios · 91–97% · 1 not run');
  });

  test('picking the columns dimension for rows swaps the two', () => {
    renderGrid();
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'Location' } });
    expect(screen.getByLabelText('Columns')).toHaveValue('Household');
  });

  test("the filters narrow each axis to the values they pick", () => {
    const filters = { dimensions: { Location: ['Austin'] }, labels: [] };
    renderGrid(scenarios.filter((s) => s.tags?.dimensions.Location === 'Austin'), filters);
    expect(headers().slice(1)).toEqual(['Austin']);
    expect(rowHeaders()).toEqual(['Married', 'Single']);
  });

  test('with no dimensions, says how to start', () => {
    renderGrid([{ id: 'x', name: 'x', tags: { dimensions: {}, labels: ['idea'] } }]);
    expect(screen.getByText(/Tag scenarios with a dimension/)).toBeInTheDocument();
  });
});
