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
  const onCreate = jest.fn();
  render(<CompareGrid scenarios={shown} vocabulary={tagVocabulary(shown)} filters={filters} onLoad={onLoad} onCreate={onCreate} />);
  return { onLoad, onCreate };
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

  test('a cell with no scenario is empty, and offers to create one; a "(none)" cell does not', () => {
    renderGrid();
    expect(cell('Household Married, Location Lisbon')).toHaveTextContent(/^—\+ Create$/);
    expect(cell('Household (none), Location Austin')).toHaveTextContent(/^—$/);
  });

  test('creating from a neighbor copies it with that tag changed', () => {
    const { onCreate } = renderGrid([
      scenario('Austin married', { Household: 'Married', Location: 'Austin' }, { rate: 0.9 }),
      scenario('Lisbon single', { Household: 'Single', Location: 'Lisbon' }, { rate: 0.8 }),
    ]);
    // Single + Austin: Austin married is in its column, Lisbon single in its row.
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Austin' }));
    const picker = screen.getByLabelText('Create Household: Single, Location: Austin');
    expect(picker).toHaveTextContent('2 scenarios are one tag away');
    expect(picker).toHaveTextContent('Start from "Austin married" (change Household: Married → Single)');
    expect(picker).toHaveTextContent('Start from "Lisbon single" (change Location: Lisbon → Austin)');
    fireEvent.click(within(picker).getByRole('button', { name: 'Start from Lisbon single' }));
    expect(onCreate).toHaveBeenCalledWith({
      fromId: 'Lisbon single',
      tags: { dimensions: { Household: 'Single', Location: 'Austin' }, labels: [] },
      name: 'Lisbon single (Austin)',
      note: expect.stringContaining('Copied from "Lisbon single", with Location: Austin.'),
    });
    expect(screen.queryByLabelText(/^Create Household: /)).toBeNull();
  });

  test('the picker closes when a filter hides its cell or a save fills it', () => {
    const shown = [scenario('Austin married', { Household: 'Married', Location: 'Austin' }), scenario('Lisbon single', { Household: 'Single', Location: 'Lisbon' })];
    const grid = (list: GridScenario[], filters: TagFilters = emptyFilters()) => (
      <CompareGrid scenarios={list} vocabulary={tagVocabulary(shown)} filters={filters} onLoad={jest.fn()} onCreate={jest.fn()} />
    );
    const { rerender } = render(grid(shown));
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Austin' }));
    const picker = () => screen.queryByLabelText('Create Household: Single, Location: Austin');
    open();
    expect(picker()).not.toBeNull();
    rerender(grid(shown.slice(1), { dimensions: { Location: ['Lisbon'] }, labels: [] }));
    expect(picker()).toBeNull();
    rerender(grid(shown));
    // Closed for good: it does not come back when the cell shows again.
    expect(picker()).toBeNull();
    open();
    rerender(grid([...shown, scenario('Austin single', { Household: 'Single', Location: 'Austin' })]));
    expect(picker()).toBeNull();
    // A filter on the rows hides it too.
    rerender(grid(shown));
    open();
    rerender(grid(shown.slice(0, 1), { dimensions: { Household: ['Married'] }, labels: [] }));
    expect(picker()).toBeNull();
  });

  test('a neighbor without the tag gets it added', () => {
    renderGrid([scenario('Lisbon idea', { Location: 'Lisbon' }), scenario('Austin single', { Household: 'Single', Location: 'Austin' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Lisbon' }));
    expect(screen.getByLabelText('Create Household: Single, Location: Lisbon')).toHaveTextContent(
      'Start from "Lisbon idea" (add Household: Single)'
    );
  });

  test('with no neighbor, starts from the form with the cell\'s tags and any pinned one', () => {
    // The filter pins Career to BigCo, which leaves one scenario: Married in Austin.
    const shown = [scenario('Austin married', { Household: 'Married', Location: 'Austin', Career: 'BigCo' }, { rate: 0.9 })];
    const all = [...shown, scenario('Lisbon single', { Household: 'Single', Location: 'Lisbon', Career: 'Freelance' })];
    const onCreate = jest.fn();
    render(
      <CompareGrid
        scenarios={shown}
        vocabulary={tagVocabulary(all)}
        filters={{ dimensions: { Career: ['BigCo'] }, labels: [] }}
        onLoad={jest.fn()}
        onCreate={onCreate}
      />
    );
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'Household' } });
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'Location' } });
    // Single + Lisbon shares neither a row nor a column with Austin married.
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Lisbon' }));
    const picker = screen.getByLabelText('Create Household: Single, Location: Lisbon');
    expect(picker).toHaveTextContent('No scenario in this row or column');
    fireEvent.click(within(picker).getByRole('button', { name: 'Start from the form' }));
    expect(onCreate).toHaveBeenCalledWith({
      tags: { dimensions: { Household: 'Single', Location: 'Lisbon', Career: 'BigCo' }, labels: [] },
      name: 'Single, Lisbon',
      note: expect.stringContaining('Starts from the settings in the form now.'),
    });
  });

  test('from the form, only a filter on one value or one label adds a tag', () => {
    const shown = [{ ...scenario('Austin married', { Household: 'Married', Location: 'Austin', Career: 'BigCo' }), tags: { dimensions: { Household: 'Married', Location: 'Austin', Career: 'BigCo' }, labels: ['favorite'] } }];
    const onCreate = jest.fn();
    render(
      <CompareGrid
        scenarios={shown}
        vocabulary={tagVocabulary([...shown, scenario('Lisbon single', { Household: 'Single', Location: 'Lisbon', Team: 'A', Region: 'EU' })])}
        filters={{ dimensions: { Career: ['BigCo'], Team: ['A', 'B'], Region: ['(none)'] }, labels: ['favorite'] }}
        onLoad={jest.fn()}
        onCreate={onCreate}
      />
    );
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'Household' } });
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'Location' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Lisbon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start from the form' }));
    expect(onCreate.mock.calls[0][0].tags).toEqual({
      dimensions: { Household: 'Single', Location: 'Lisbon', Career: 'BigCo' },
      labels: ['favorite'],
    });
  });

  test('with one axis, a neighbor is any scenario in another row, and the name is the row', () => {
    const shown = [scenario('Austin married', { Household: 'Married', Location: 'Austin' }), scenario('Lisbon idea', { Location: 'Lisbon' })];
    const onCreate = jest.fn();
    // Single comes from a scenario the filters hide.
    const vocabulary = tagVocabulary([...shown, scenario('Hidden', { Household: 'Single' })]);
    render(<CompareGrid scenarios={shown} vocabulary={vocabulary} filters={emptyFilters()} onLoad={jest.fn()} onCreate={onCreate} />);
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Single' }));
    const picker = screen.getByLabelText('Create Household: Single');
    expect(picker).toHaveTextContent('Start from "Austin married" (change Household: Married → Single)');
    expect(picker).toHaveTextContent('Start from "Lisbon idea" (add Household: Single)');
    fireEvent.click(within(picker).getByRole('button', { name: 'Start from Lisbon idea' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      fromId: 'Lisbon idea',
      tags: { dimensions: { Location: 'Lisbon', Household: 'Single' }, labels: [] },
      name: 'Lisbon idea (Single)',
    }));
  });

  test('changing the axes closes the picker', () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: 'Create Household Married, Location Lisbon' }));
    expect(screen.getByLabelText('Create Household: Married, Location: Lisbon')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    expect(screen.queryByLabelText('Create Household: Married, Location: Lisbon')).toBeNull();
  });

  test('Cancel, or a second click on "+ Create", closes the picker', () => {
    renderGrid();
    const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create Household Married, Location Lisbon' }));
    const picker = () => screen.queryByLabelText('Create Household: Married, Location: Lisbon');
    create();
    fireEvent.click(within(picker()!).getByRole('button', { name: 'Cancel' }));
    expect(picker()).toBeNull();
    create();
    create();
    expect(picker()).toBeNull();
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
        onCreate={jest.fn()}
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
      <CompareGrid scenarios={scenarios} vocabulary={tagVocabulary(scenarios)} filters={emptyFilters()} onLoad={onLoad} onCreate={jest.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    expect(screen.getByLabelText('Rows')).toHaveValue('Location');
    // Every Location tag is edited away.
    const withoutLocation = scenarios.map((s) => ({ ...s, tags: { dimensions: { Household: s.tags!.dimensions.Household ?? 'Single' }, labels: [] } }));
    rerender(<CompareGrid scenarios={withoutLocation} vocabulary={tagVocabulary(withoutLocation)} filters={emptyFilters()} onLoad={onLoad} onCreate={jest.fn()} />);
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

  describe('Split by', () => {
    const career = [
      scenario('Austin married, BigCo', { Household: 'Married', Location: 'Austin', Career: 'BigCo' }, { rate: 0.95 }),
      scenario('Lisbon single, BigCo', { Household: 'Single', Location: 'Lisbon', Career: 'BigCo' }, { rate: 0.8 }),
      scenario('Austin single, Freelance', { Household: 'Single', Location: 'Austin', Career: 'Freelance' }, { rate: 0.7 }),
      scenario('Austin married, no career', { Household: 'Married', Location: 'Austin' }, { rate: 0.6 }),
    ];
    const grids = () => screen.getAllByRole('table').map((table) => table.getAttribute('aria-label'));
    const renderSplit = () => {
      const { onLoad, onCreate } = renderGrid(career);
      fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'Household' } });
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'Location' } });
      return { onLoad, onCreate };
    };

    test('shows one grid per value of the third dimension, with the same rows and columns', () => {
      renderSplit();
      expect(grids()).toEqual(['Compare grid']);
      // Only the dimension that is neither rows nor columns is offered.
      expect(within(screen.getByLabelText('Split by')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nothing', 'Career']);
      fireEvent.change(screen.getByLabelText('Split by'), { target: { value: 'Career' } });
      expect(grids()).toEqual(['Compare grid, Career BigCo', 'Compare grid, Career Freelance', 'Compare grid, Career (none)']);
      screen.getAllByRole('table').forEach((table) => {
        expect(within(table).getAllByRole('rowheader').map((th) => th.textContent)).toEqual(['Married', 'Single']);
      });
      // Each cell holds only its split's scenarios.
      expect(cell('Household Married, Location Austin, Career BigCo')).toHaveTextContent('95% · 2040Austin married, BigCo');
      expect(cell('Household Married, Location Austin, Career (none)')).toHaveTextContent('60% · 2040Austin married, no career');
      expect(cell('Household Single, Location Austin, Career BigCo')).toHaveTextContent(/^—\+ Create$/);
    });

    test('creating in a split keeps its value, and neighbors come from the same split', () => {
      const { onCreate } = renderSplit();
      fireEvent.change(screen.getByLabelText('Split by'), { target: { value: 'Career' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Austin, Career BigCo' }));
      const picker = screen.getByLabelText('Create Household: Single, Location: Austin, Career: BigCo');
      // Austin single, Freelance is in another split, so only the BigCo scenarios are neighbors.
      expect(within(picker).getAllByRole('button', { name: /^Start from/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
        'Start from Austin married, BigCo',
        'Start from Lisbon single, BigCo',
      ]);
      fireEvent.click(within(picker).getByRole('button', { name: 'Start from Lisbon single, BigCo' }));
      expect(onCreate.mock.calls[0][0].tags).toEqual({ dimensions: { Household: 'Single', Location: 'Austin', Career: 'BigCo' }, labels: [] });

      // With no neighbor in its split, the form start gets the split's tag.
      fireEvent.click(screen.getByRole('button', { name: 'Create Household Married, Location Lisbon, Career Freelance' }));
      fireEvent.click(screen.getByRole('button', { name: 'Start from the form' }));
      expect(onCreate.mock.calls[1][0]).toEqual(expect.objectContaining({
        tags: { dimensions: { Household: 'Married', Location: 'Lisbon', Career: 'Freelance' }, labels: [] },
      }));
    });

    test('a "(none)" split adds no tag for it', () => {
      const { onCreate } = renderSplit();
      fireEvent.change(screen.getByLabelText('Split by'), { target: { value: 'Career' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Household Single, Location Austin, Career (none)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Start from Austin married, no career' }));
      expect(onCreate.mock.calls[0][0].tags).toEqual({ dimensions: { Household: 'Single', Location: 'Austin' }, labels: [] });
    });

    test('moving the split dimension to rows or columns turns the split off', () => {
      renderSplit();
      fireEvent.change(screen.getByLabelText('Split by'), { target: { value: 'Career' } });
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'Career' } });
      expect(grids()).toEqual(['Compare grid']);
      expect(screen.getByLabelText('Split by')).toHaveValue('');
      // It stays off when Career leaves the columns again.
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'Location' } });
      expect(grids()).toEqual(['Compare grid']);
    });

    test('Swap keeps the split', () => {
      renderSplit();
      fireEvent.change(screen.getByLabelText('Split by'), { target: { value: 'Career' } });
      fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
      expect(grids()).toHaveLength(3);
      expect(cell('Location Austin, Household Married, Career BigCo')).toHaveTextContent('Austin married, BigCo');
    });
  });
});

