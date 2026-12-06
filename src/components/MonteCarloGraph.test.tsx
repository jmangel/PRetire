import { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import MonteCarloGraph, {
  clampForLogScale,
  LOG_SCALE_FLOOR,
  logScaleTicks,
  logTickLabel,
  milestoneMarkers,
  MilestoneLabel,
  collectBalancesByYear,
  computeBaseTooltipData,
  computeYearExtents,
  CustomTooltip,
  mergeReadyLine,
  mergeTooltipReadyLine,
  ReadyLineSeries,
  toPercentilesEntry,
  visibleLineKeysFor,
  visibleYValuesFor,
} from './MonteCarloGraph';
import { MonteCarloResult } from '../calculators/PlanInputs';

// ResponsiveContainer measures its parent, which is always 0x0 in jsdom, so
// give the chart a fixed size to make it render.
jest.mock('recharts', () => {
  const recharts = jest.requireActual('recharts');
  return {
    ...recharts,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      jest.requireActual('react').cloneElement(children, { width: 800, height: 500 }),
  };
});

const data = [2030, 2031, 2032, 2033, 2034].map((year) => ({ year, median: year * 10 }));
const line = (overrides: Partial<ReadyLineSeries> = {}): ReadyLineSeries => ({
  values: [100, 101, 102, 103, 104],
  startYear: 2030,
  label: 'Ready line (90%)',
  ...overrides,
});

describe('mergeReadyLine', () => {
  test('passes the data through unchanged without a ready line', () => {
    expect(mergeReadyLine(data)).toBe(data);
  });

  test("attaches each year's value", () => {
    expect(mergeReadyLine(data, line()).map((entry) => entry.readyLine)).toEqual([100, 101, 102, 103, 104]);
  });

  test('stops the line at lastYear but keeps showing balances after it', () => {
    const merged = mergeReadyLine(data, line({ lastYear: 2031 }));

    expect(merged.map((entry) => entry.year)).toEqual([2030, 2031, 2032, 2033, 2034]);
    expect(merged.map((entry) => entry.readyLine)).toEqual([100, 101, undefined, undefined, undefined]);
    expect(merged[4].median).toBe(20340);
  });

  test('leaves out values that are not finite', () => {
    const merged = mergeReadyLine(data, line({ values: [100, Infinity, 102, NaN, 104] }));

    expect(merged.map((entry) => entry.readyLine)).toEqual([100, undefined, 102, undefined, 104]);
  });
});

// Two futures' balances per year, plus the steady-returns path.
const rawData = [
  { year: 2030, series1: 10, series2: 30, deterministic: 20 },
  { year: 2031, series1: 15, series2: 45, deterministic: 25 },
  { year: 2032, series1: 5, series2: 60, deterministic: 40 },
];
const percentileData = rawData.map(({ year, deterministic }) => ({
  year, deterministic, max: year + 2, p90: 0, p80: 0, p70: 0, p60: 0,
  median: year, p40: 0, p30: 0, p20: 0, p10: 0, min: year - 2,
}));

describe('computeBaseTooltipData', () => {
  test('computes percentiles from raw futures, leaving out the steady-returns path', () => {
    const data = computeBaseTooltipData({ series: rawData });

    expect(data[2031]).toMatchObject({ year: 2031, min: 15, max: 45, median: 45, deterministic: 25 });
  });

  test('uses the precomputed percentiles as they are', () => {
    expect(computeBaseTooltipData({ percentiles: percentileData })[2031]).toBe(percentileData[1]);
  });
});

describe('mergeTooltipReadyLine', () => {
  test("adds the ready-line value for each year it's drawn", () => {
    const base = computeBaseTooltipData({ series: rawData });
    const chartData = mergeReadyLine(rawData, line({ values: [100, 101, 102], lastYear: 2030 }));

    const data = mergeTooltipReadyLine(base, chartData);

    expect(Object.keys(data)).toEqual(['2030', '2031', '2032']);
    expect(data[2030]).toMatchObject({ readyLine: 100, max: 30 });
    expect(data[2031]).not.toHaveProperty('readyLine');
  });
});

describe('computeYearExtents and visibleYValuesFor', () => {
  test('fit all futures and the steady-returns path by default', () => {
    const extents = computeYearExtents(rawData, { excludeMinMax: false, onlyShowDeterministicLine: false });

    expect(extents[2032]).toEqual([5, 60]);
  });

  test('leave out min and max when excludeMinMax is on', () => {
    const extents = computeYearExtents(percentileData, { excludeMinMax: true, onlyShowDeterministicLine: false });

    expect(extents[2030]).toEqual([0, 2030]);
  });

  test('fit only the steady-returns path when that is all that is shown', () => {
    const extents = computeYearExtents(rawData, { excludeMinMax: false, onlyShowDeterministicLine: true });

    expect(extents).toEqual({ 2030: [20, 20], 2031: [25, 25], 2032: [40, 40] });
  });

  test("also fit the ready line, only where it's drawn", () => {
    const extents = computeYearExtents(rawData, { excludeMinMax: false, onlyShowDeterministicLine: true });
    const chartData = mergeReadyLine(rawData, line({ values: [500, 600, 700], lastYear: 2031 }));

    expect(visibleYValuesFor(chartData, extents)).toEqual([20, 20, 500, 25, 25, 600, 40, 40]);
  });

  test("on a log scale, leave out only the ready line's end point", () => {
    const extents = computeYearExtents(rawData, { excludeMinMax: false, onlyShowDeterministicLine: true });
    // On a log scale the chart raises values below the floor to it first.
    const chartData = mergeReadyLine(rawData, line({ values: [50000, LOG_SCALE_FLOOR, LOG_SCALE_FLOOR] }));

    expect(visibleYValuesFor(chartData, extents)).toEqual([20, 20, 50000, 25, 25, LOG_SCALE_FLOOR, 40, 40, LOG_SCALE_FLOOR]);
    // A $0 year before the end still counts, so the line stays on the chart.
    expect(visibleYValuesFor(chartData, extents, { logScale: true })).toEqual([20, 20, 50000, 25, 25, LOG_SCALE_FLOOR, 40, 40]);
  });
});

describe('MonteCarloGraph', () => {
  const result = (balances: number[]): MonteCarloResult =>
    balances.map((balance, k) => ({
      year: 2030 + k,
      balance,
      inflationAdjustedBalance: balance,
      inflation: 0,
      monthlyExpenses: 0,
      inflationAdjustedMonthlyExpenses: 0,
    }));
  const renderGraph = (
    readyLine: ReadyLineSeries,
    plannedRetirementYear?: number,
    extra: Partial<Parameters<typeof MonteCarloGraph>[0]> = {}
  ) =>
    render(
      <MonteCarloGraph
        results={[result([100, 200, 300, 400]), result([150, 250, 350, 450])]}
        inflationAdjusted
        onlyShowPercentiles
        excludeMinMax={false}
        onlyShowDeterministicLine={false}
        readyLine={readyLine}
        plannedRetirementYear={plannedRetirementYear}
        {...extra}
      />
    );
  // The chart's SVG parts have no roles or labels to query by, so these
  // tests find them by Recharts' class names and the ready line's color.
  const readyLineDots = (container: HTMLElement) =>
    // eslint-disable-next-line testing-library/no-node-access
    container.querySelectorAll('.recharts-line-dot[fill="#198754"]');

  test('draws a single visible ready-line point as a dot, with the retirement marker', () => {
    const { container } = renderGraph(line({ values: [120, 220, 320, 420], lastYear: 2030 }), 2030);

    expect(readyLineDots(container)).toHaveLength(1);
    expect(screen.getByText('Planned retirement')).toBeInTheDocument();
  });

  test('draws a plain line, without dots, when two or more points are visible', () => {
    const { container } = renderGraph(line({ values: [120, 220, 320, 420], lastYear: 2031 }), 2031);

    expect(readyLineDots(container)).toHaveLength(0);
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.recharts-line-curve[stroke="#198754"]')).toBeInTheDocument();
  });

  test('leaves out the retirement marker when that year is not on the chart', () => {
    renderGraph(line(), 2050);

    expect(screen.queryByText('Planned retirement')).not.toBeInTheDocument();
  });

  test('marks milestones on the chart, by name, and shades the middle half of ready years', () => {
    const { container } = renderGraph(line(), undefined, {
      milestones: [
        { name: 'Kids start college', date: '2031-09-01', year: 2031 },
        { name: 'Too late', date: '2050-01-01', year: 2050 },
      ],
      readyRange: [2031, 2033],
    });

    expect(screen.getByText('Kids start college')).toBeInTheDocument();
    expect(screen.queryByText('Too late')).not.toBeInTheDocument();
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.recharts-reference-area')).toBeInTheDocument();
  });

  test('shades a single ready year too', () => {
    const { container } = renderGraph(line(), undefined, { readyRange: [2031, 2031] });

    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const shading = container.querySelector('.balance-ready-years');
    expect(Number(shading?.getAttribute('width'))).toBeGreaterThan(0);
  });

  test('shades no ready years when that range is not on the chart', () => {
    const { container } = renderGraph(line(), undefined, { readyRange: [2031, 2050] });

    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.recharts-reference-area')).not.toBeInTheDocument();
  });
});

describe('milestoneMarkers', () => {
  // As the tests' chart: 800px wide, so the plot is 655px from x = 90.
  const WIDTH = 800;
  const milestone = (name: string, date: string) => ({ name, date, year: Number(date.slice(0, 4)) });

  test('one marker per year on the chart, with every name that year in date order', () => {
    expect(
      milestoneMarkers(
        [
          milestone('A', '2031-09-01'),
          milestone('', '2031-01-01'),
          milestone('B', '2032-01-01'),
          milestone('D', '2034-01-01'),
          milestone('Off the chart', '2099-01-01'),
        ],
        [2030, 2031, 2032, 2033, 2034],
        WIDTH
      )
    ).toEqual([
      // Far apart, so they all fit in the first row.
      { year: 2031, text: 'Unnamed milestone, A', fullText: 'Unnamed milestone, A', row: 0, leftOfLine: false },
      { year: 2032, text: 'B', fullText: 'B', row: 0, leftOfLine: false },
      // At the right edge, so its label is left of its line.
      { year: 2034, text: 'D', fullText: 'D', row: 0, leftOfLine: true },
    ]);
  });

  test('labels that would overlap take the next row, and long ones are shortened', () => {
    const years = Array.from({ length: 71 }, (_, k) => 2030 + k);
    const long = 'Sell the house and move somewhere warm by the sea with the dog';
    const markers = milestoneMarkers(
      [
        milestone('Kids start college', '2040-09-01'),
        milestone('Sam changes jobs', '2041-01-01'),
        milestone('Move house', '2043-01-01'),
        milestone('Downsize', '2060-01-01'),
        milestone(long, '2099-01-01'),
      ],
      years,
      WIDTH
    );
    expect(markers.map(({ year, row }) => [year, row])).toEqual([
      [2040, 0],
      [2041, 1],
      [2043, 2],
      [2060, 0],
      // Far from the others, so back in the first row, left of its line.
      [2099, 0],
    ]);
    const last = markers[markers.length - 1];
    expect(last.fullText).toBe(long);
    expect(last.text).toMatch(/^Sell the house and move.*…$/);
    expect(last.text.length).toBeLessThan(long.length);
    expect(last.leftOfLine).toBe(true);
  });

  test('a label left of its line ends at the line, and a shortened one has its full name as a tooltip', () => {
    const { container } = render(
      <svg>
        <MilestoneLabel
          viewBox={{ x: 500, y: 5 }}
          marker={{ year: 2099, text: 'Sell the…', fullText: 'Sell the house', row: 1, leftOfLine: true }}
        />
      </svg>
    );
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const label = container.querySelector('text')!;
    expect(label.getAttribute('text-anchor')).toBe('end');
    expect(Number(label.getAttribute('x'))).toBeLessThan(500);
    expect(Number(label.getAttribute('y'))).toBe(5 + 14 + 16 * 2);
    // eslint-disable-next-line testing-library/no-node-access
    expect(label.querySelector('title')?.textContent).toBe('Sell the house');
  });

  test('a label with no room in any row is left out, but its line is still drawn', () => {
    const years = Array.from({ length: 71 }, (_, k) => 2030 + k);
    const markers = milestoneMarkers(
      ['A long first name', 'A long second one', 'A long third one', 'A long fourth one', 'A long fifth one'].map(
        (name, k) => milestone(name, `${2040 + k}-01-01`)
      ),
      years,
      WIDTH
    );
    expect(markers.map(({ row }) => row)).toEqual([0, 1, 2, 3, undefined]);
  });

  test('on a phone, labels are shorter', () => {
    const [marker] = milestoneMarkers([milestone('Sell the house and move', '2040-01-01')], [2030, 2040, 2050], 390);
    expect(marker.text.length).toBeLessThan('Sell the house and move'.length);
  });
});

describe('MonteCarloGraph lines and axis', () => {
  const result = (balances: number[]): MonteCarloResult =>
    balances.map((balance, k) => ({
      year: 2030 + k,
      balance,
      inflationAdjustedBalance: balance,
      inflation: 0,
      monthlyExpenses: 0,
      inflationAdjustedMonthlyExpenses: 0,
    }));

  test('draws the median darkest and thickest of the percentile lines', () => {
    const { container } = render(
      <MonteCarloGraph
        results={[result([100, 200, 300]), result([150, 250, 350]), result([120, 220, 320])]}
        inflationAdjusted
        onlyShowPercentiles
        excludeMinMax={false}
        onlyShowDeterministicLine={false}
      />
    );
    // Recharts' lines have no roles or labels, so find them by class name.
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const curves = Array.from(container.querySelectorAll('.recharts-line-curve'));
    const median = curves.find((curve) => curve.getAttribute('stroke') === '#104281');
    expect(median).toBeDefined();
    expect(median!.getAttribute('stroke-width')).toBe('2');
    const others = curves.filter((curve) => curve !== median);
    expect(others.every((curve) => curve.getAttribute('stroke-width') === '1')).toBe(true);
  });

  test('gives every y-axis tick its own label on a narrow range', () => {
    const { container } = render(
      <MonteCarloGraph
        results={[result([1000000, 1004000, 1008000]), result([1001000, 1005000, 1009000])]}
        inflationAdjusted
        onlyShowPercentiles
        excludeMinMax={false}
        onlyShowDeterministicLine={false}
      />
    );
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const labels = Array.from(container.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value'))
      .map((tick) => tick.textContent);
    expect(labels.length).toBeGreaterThan(2);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('visibleLineKeysFor', () => {
  const percentileKeys = ['max', 'p90', 'p80', 'p70', 'p60', 'median', 'p40', 'p30', 'p20', 'p10', 'min', 'deterministic'];

  test('draws every series, so every row gets a color key, by default', () => {
    expect(visibleLineKeysFor(percentileKeys, { excludeMinMax: false, onlyShowDeterministicLine: false }))
      .toEqual(percentileKeys);
  });

  test('leaves min and max without a line or key when they are excluded', () => {
    const keys = visibleLineKeysFor(percentileKeys, { excludeMinMax: true, onlyShowDeterministicLine: false });
    expect(keys).not.toContain('min');
    expect(keys).not.toContain('max');
    expect(keys).toContain('median');
    expect(keys).toContain('deterministic');
  });

  test('keys only the steady-returns path when it is shown alone', () => {
    expect(visibleLineKeysFor(percentileKeys, { excludeMinMax: true, onlyShowDeterministicLine: true }))
      .toEqual(['deterministic']);
  });

  test("keys no percentile rows when every future is drawn, since they aren't lines", () => {
    expect(visibleLineKeysFor(['series1', 'series2', 'deterministic'], { excludeMinMax: true, onlyShowDeterministicLine: false }))
      .toEqual(['series1', 'series2', 'deterministic']);
  });
});

describe('CustomTooltip', () => {
  const tooltipData = computeBaseTooltipData({ series: rawData });

  test('notes that the ready line is not shown after the planned retirement year', () => {
    render(<CustomTooltip label="2032" tooltipData={tooltipData} readyLineLabel="Ready line (90%)" readyLineLastYear={2031} />);

    expect(screen.getByText('Ready line: not shown after planned retirement')).toBeInTheDocument();
  });

  test('shows the ready-line value, without the note, up to that year', () => {
    render(
      <CustomTooltip
        label="2031"
        tooltipData={{ ...tooltipData, 2031: { ...tooltipData[2031], readyLine: 1000 } }}
        readyLineLabel="Ready line (90%)"
        readyLineLastYear={2031}
      />
    );

    expect(screen.getByText('Ready line (90%): $1K')).toBeInTheDocument();
    expect(screen.queryByText('Ready line: not shown after planned retirement')).not.toBeInTheDocument();
  });
  test('gives a color key only to the rows drawn as lines', () => {
    const { container } = render(
      <CustomTooltip label="2031" tooltipData={tooltipData} lineColors={{ median: '#123456', deterministic: '#0d6efd' }} />
    );

    // The swatches are decorative SVG, hidden from accessibility queries, so
    // their strokes can only be read from the DOM.
    const strokeOf = (text: string) =>
      // eslint-disable-next-line testing-library/no-node-access
      screen.getByText(text, { exact: false }).querySelector('line')?.getAttribute('stroke');
    expect(strokeOf('Median:')).toBe('#123456');
    expect(strokeOf('Steady-returns path:')).toBe('#0d6efd');
    expect(strokeOf('Max:')).toBeFalsy();
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelectorAll('svg')).toHaveLength(12);
  });

  // Recharts hides an inactive tooltip with visibility: hidden on its
  // wrapper. A swatch set to visible would override that and stay on screen.
  test('never marks a color key visible, so a hidden tooltip hides it too', () => {
    const { container } = render(
      <div style={{ visibility: 'hidden' }}>
        <CustomTooltip label="2031" tooltipData={tooltipData} lineColors={{ median: '#123456', deterministic: '#0d6efd' }} />
      </div>
    );
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const swatches = Array.from(container.querySelectorAll('svg'));
    expect(swatches.every((swatch) => getComputedStyle(swatch).visibility === 'hidden')).toBe(true);
  });
});

describe('collectBalancesByYear', () => {
  const result = (years: number[], base: number): MonteCarloResult =>
    years.map((year) => ({
      year,
      balance: base + year,
      inflationAdjustedBalance: base + year + 0.5,
      inflation: 0,
      monthlyExpenses: 0,
      inflationAdjustedMonthlyExpenses: 0,
    }));

  test('gives one entry per year, in first-seen order, with every value', () => {
    const entries = collectBalancesByYear(
      // Futures covering different years, and a steady-returns path with a year
      // (2033) that no future has.
      [result([2030, 2031], 1000), result([2031, 2032], 2000)],
      result([2030, 2031, 2032, 2033], 3000),
      'balance'
    );

    expect(entries).toEqual([
      { year: 2030, series1: 3030, deterministic: 5030 },
      { year: 2031, series1: 3031, series2: 4031, deterministic: 5031 },
      { year: 2032, series2: 4032, deterministic: 5032 },
      { year: 2033, deterministic: 5033 },
    ]);
  });

  test('reads the requested balance and works without a steady-returns path', () => {
    expect(collectBalancesByYear([result([2030], 1000)], undefined, 'inflationAdjustedBalance')).toEqual([
      { year: 2030, series1: 3030.5 },
    ]);
  });
});

describe('toPercentilesEntry', () => {
  test('a year only the steady-returns path has keeps just its value', () => {
    expect(toPercentilesEntry({ year: 2033, deterministic: 5033 })).toEqual({ year: 2033, deterministic: 5033 });
  });

  test("summarizes the futures' balances and leaves the steady-returns path out of them", () => {
    const entry = toPercentilesEntry({ year: 2031, series1: 10, series2: 30, series3: 20, deterministic: 999 });

    expect(entry.min).toBe(10);
    expect(entry.median).toBe(20);
    expect(entry.max).toBe(30);
    expect(entry.deterministic).toBe(999);
  });
});

describe('log scale', () => {
  test('raises values below the floor to it, leaving the year alone', () => {
    expect(clampForLogScale([{ year: 2030, series1: -5000, series2: 200, series3: 25000 }])).toEqual([
      { year: 2030, series1: 1000, series2: 1000, series3: 25000 },
    ]);
  });

  test('ticks run from the power of ten at or below the lowest value to the one at or above the highest', () => {
    expect(logScaleTicks([42000, 3500000])).toEqual([[10000, 100000, 1000000, 10000000], [10000, 10000000]]);
    // Never below the floor, and always at least two ticks.
    expect(logScaleTicks([-5000, 0, 1000])).toEqual([[1000, 10000], [1000, 10000]]);
    expect(logScaleTicks([])).toEqual([[1000, 10000], [1000, 10000]]);
  });

  test('a huge range thins to every few powers of ten instead of crowding the axis', () => {
    const [ticks, domain] = logScaleTicks([5000, 3e18]); // up to quintillions
    expect(ticks.length).toBeLessThanOrEqual(8);
    expect(ticks[0]).toBe(1000);
    expect(domain[1]).toBeGreaterThanOrEqual(3e18);
  });

  test('labels ticks compactly', () => {
    expect([1000, 1e5, 1e6, 1e9, 1e12].map((value) => logTickLabel(value))).toEqual([
      '≤ $1K', '$100K', '$1M', '$1B', '$1T',
    ]);
    expect(logTickLabel(1e18)).toBe('$1E18');
  });
});
