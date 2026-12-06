import {
  LineChart,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Line,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import { MonteCarloResult } from "../calculators/PlanInputs";
import { ChartMilestone } from "../calculators/MonteCarlo";
import { useMemo } from "react";
import { axisDollarFormatter, compactDollarFormatter } from "./MonteCarloForm";
import { CHART_CONTAINER_WIDTH, CHART_SIDE_MARGINS, CHART_Y_AXIS_WIDTH, plotWidth } from "./chartLayout";

type Percentiles = {
  max: number,
  p90: number,
  p80: number,
  p70: number,
  p60: number,
  median: number,
  p40: number,
  p30: number,
  p20: number,
  p10: number,
  min: number,
};

export type PercentilesChartData = Percentiles & { year: number; deterministic?: number; readyLine?: number };

/** A ready line to draw on the chart: values[k] is for year startYear + k. */
export type ReadyLineSeries = {
  values: number[];
  startYear: number;
  /** Last year to draw, if the line should stop early (e.g. at retirement). */
  lastYear?: number;
  label: string;
};

// Keys in the chart data that aren't simulated balances.
const NON_BALANCE_KEYS = ['year', 'deterministic', 'readyLine'];

/**
 * Add the ready line to the chart data: each year's ready-line value up to
 * lastYear. Values that aren't
 * finite (possible with extreme volatility inputs) are left out so they
 * can't break the y-axis. Balances are never cut off by lastYear.
 */
export const mergeReadyLine = <T extends { year: number }>(
  data: T[],
  readyLine?: ReadyLineSeries
): Array<T & { readyLine?: number }> => {
  if (!readyLine) return data;

  const { lastYear, startYear, values } = readyLine;

  return data.map((entry) => {
    const value = values[entry.year - startYear];
    const show =
      value !== undefined &&
      Number.isFinite(value) &&
      (lastYear === undefined || entry.year <= lastYear);
    return show ? { ...entry, readyLine: value } : entry;
  });
};

type TooltipData = Record<string, PercentilesChartData | Percentiles>;

/**
 * The lowest value a log-scale chart shows. A log scale can't draw $0 or a
 * negative balance, so anything lower (like a future that has run out) is
 * drawn at this floor. The tooltip still shows the real values.
 */
export const LOG_SCALE_FLOOR = 1000;

/** Each plotted value raised to at least the floor, for a log-scale chart. */
export const clampForLogScale = <T extends object>(data: T[], floor = LOG_SCALE_FLOOR): T[] =>
  data.map((entry) => {
    const clamped: Record<string, number> = {};
    Object.entries(entry).forEach(([key, value]) => {
      clamped[key] = key === 'year' || !(value < floor) ? value : floor;
    });
    return clamped as unknown as T;
  });

const MAX_LOG_TICKS = 8;

/**
 * Ticks and domain for a log-scale axis: powers of ten from the one at or
 * below the lowest value (never below the floor) to the one at or above the
 * highest. The axis fits the results, so a huge range (say, up to
 * quintillions) gets every second or third power instead of a crowd of
 * ticks.
 */
export const logScaleTicks = (values: number[], floor = LOG_SCALE_FLOOR): [number[], [number, number]] => {
  const finite = values.filter((value) => Number.isFinite(value));
  const low = Math.max(floor, finite.length > 0 ? getMin(finite) : floor);
  const high = Math.max(low, finite.length > 0 ? getMax(finite) : floor);
  const first = Math.floor(Math.log10(low));
  const powers = Math.max(1, Math.ceil(Math.log10(high)) - first);
  const step = Math.ceil(powers / (MAX_LOG_TICKS - 1));
  const count = Math.ceil(powers / step) + 1;
  const ticks = Array.from({ length: count }, (_, i) => 10 ** (first + i * step));
  return [ticks, [ticks[0], ticks[ticks.length - 1]]];
};

const compactDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 0,
});
const scientificDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'scientific', maximumFractionDigits: 0,
});

/**
 * A log-scale tick label: $1K, $10M, $1T. Compact notation stops at
 * trillions, so anything from a quadrillion up is written like $1E18.
 */
export const logTickLabel = (value: number, floor = LOG_SCALE_FLOOR) => {
  const label = value < 1e15 ? compactDollars.format(value) : scientificDollars.format(value);
  return value <= floor ? `≤ ${label}` : label;
};

/** One year's percentiles from every simulated balance in that year's entry. */
const percentilesOf = (series: Record<string, number>): Percentiles | undefined => {
  const yearBalances = Object.entries(series)
    .filter(([key]) => !NON_BALANCE_KEYS.includes(key))
    .map(([, value]) => value)
    .sort((a, b) => a - b);
  if (yearBalances.length === 0) return undefined;

  return {
    max: yearBalances[yearBalances.length - 1],
    p90: yearBalances[Math.floor(yearBalances.length * .9)],
    p80: yearBalances[Math.floor(yearBalances.length * .8)],
    p70: yearBalances[Math.floor(yearBalances.length * .7)],
    p60: yearBalances[Math.floor(yearBalances.length * .6)],
    median: yearBalances[Math.floor(yearBalances.length * .5)],
    p40: yearBalances[Math.floor(yearBalances.length * .4)],
    p30: yearBalances[Math.floor(yearBalances.length * .3)],
    p20: yearBalances[Math.floor(yearBalances.length * .2)],
    p10: yearBalances[Math.floor(yearBalances.length * .1)],
    min: yearBalances[0],
  };
};

/**
 * Tooltip data for each year, without the ready line. It doesn't depend on
 * the confidence slider, so it's computed once per set of results.
 */
export const computeBaseTooltipData = (
  source: { percentiles: PercentilesChartData[] } | { series: Array<Record<string, number>> }
): Record<number, PercentilesChartData> => {
  const data: Record<number, PercentilesChartData> = {};

  if ('percentiles' in source) {
    // Each entry already holds that year's percentiles. Typed all the way
    // from where they're computed, so renaming a field is a type error.
    source.percentiles.forEach((entry) => {
      data[entry.year] = entry;
    });
    return data;
  }

  source.series.forEach(({ year, ...series }) => {
    const percentiles = percentilesOf(series);
    if (!percentiles) return;
    data[year] = {
      year,
      ...percentiles,
      ...(series.deterministic !== undefined ? { deterministic: series.deterministic } : {}),
    };
  });
  return data;
};

/** Add each visible year's ready-line value to the base tooltip data. */
export const mergeTooltipReadyLine = (
  baseTooltipData: Record<number, PercentilesChartData>,
  chartData: Array<{ year: number; readyLine?: number }>
): TooltipData => {
  const data: TooltipData = {};
  chartData.forEach((entry) => {
    const base = baseTooltipData[entry.year];
    if (!base) return;
    data[entry.year] = entry.readyLine === undefined ? base : { ...base, readyLine: entry.readyLine };
  });
  return data;
};

/**
 * Each year's lowest and highest plotted value, for the y-axis. Doesn't
 * depend on the confidence slider, so it's computed once per set of results.
 */
export const computeYearExtents = (
  balanceChartData: Array<Record<string, number>>,
  options: { excludeMinMax: boolean; onlyShowDeterministicLine: boolean }
): Record<number, [number, number]> => {
  const { excludeMinMax, onlyShowDeterministicLine } = options;
  const extents: Record<number, [number, number]> = {};
  balanceChartData.forEach((entry) => {
    let values: number[];
    if (onlyShowDeterministicLine) {
      values = entry.deterministic !== undefined ? [entry.deterministic] : [];
    } else {
      values = Object.entries(entry)
        .filter(([key]) =>
          !NON_BALANCE_KEYS.includes(key) &&
          (!excludeMinMax || (key !== 'min' && key !== 'max'))
        )
        .map(([, value]) => value)
        .concat(entry.deterministic !== undefined ? entry.deterministic : []);
    }
    const finite = values.filter((value) => Number.isFinite(value));
    if (finite.length > 0) extents[entry.year] = [getMin(finite), getMax(finite)];
  });
  return extents;
};

/**
 * The y values the axis must fit: each visible year's extents plus its
 * ready-line value. On a log scale the ready line's value in the last year
 * is left out: that's its $0 end point, which would otherwise pull the axis
 * down to the floor for every plan. The line then runs off the bottom of the
 * chart in its last year. Earlier low values still count, so a line that is
 * $0 for years (other income covers every expense) stays on the chart.
 */
export const visibleYValuesFor = (
  chartData: Array<{ year: number; readyLine?: number }>,
  yearExtents: Record<number, [number, number]>,
  { logScale = false }: { logScale?: boolean } = {}
): number[] =>
  chartData.flatMap((entry, index) => [
    ...(yearExtents[entry.year] ?? []),
    ...(entry.readyLine !== undefined && !(logScale && index === chartData.length - 1) ? [entry.readyLine] : []),
  ]);

// Milestone labels: estimated widths (the chart has no text measuring) at
// a 12px font, and the rows they can take under the retirement marker's label.
const LABEL_CHAR_WIDTH = 6.5;
const LABEL_GAP = 8;
const LABEL_OFFSET = 4;
const MILESTONE_LABEL_ROWS = 4;
const LABEL_ROW_HEIGHT = 16;
const MILESTONE_COLOR = '#6f42c1';
// The shaded ready years, as on the ready-year bars.
const READY_RANGE_COLOR = '#6c757d';

export type MilestoneMarker = {
  year: number;
  /** The label as drawn, shortened with "…" if it was too long. */
  text: string;
  /** Every name that year, for the label's tooltip. */
  fullText: string;
  /** The label's row, or undefined when no row has room: the line is drawn without it. */
  row?: number;
  /** Drawn left of its line, so it doesn't run off the chart's right edge. */
  leftOfLine: boolean;
};

/**
 * One marker per year on the chart that has milestones, with their names in
 * date order, laid out for a chart this wide (in pixels). A label is at most
 * about half the plot wide; it starts at its line, or ends there when it
 * would run off the right edge. Each takes the first row where it overlaps
 * no other label. With no room in any row (many milestones on a phone), the
 * line has no label; the note under the chart lists every milestone.
 */
export const milestoneMarkers = (
  milestones: ChartMilestone[],
  years: number[],
  chartWidth: number
): MilestoneMarker[] => {
  const shown = new Set(years);
  const namesByYear = new Map<number, string[]>();
  milestones
    .filter(({ year }) => shown.has(year))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .forEach(({ name, year }) => {
      namesByYear.set(year, [...(namesByYear.get(year) ?? []), name.trim() || 'Unnamed milestone']);
    });

  const plotLeft = CHART_SIDE_MARGINS.left + CHART_Y_AXIS_WIDTH;
  const width = Math.max(0, plotWidth(chartWidth));
  const step = years.length > 1 ? width / (years.length - 1) : 0;
  const maxChars = Math.max(6, Math.floor((width * 0.45) / LABEL_CHAR_WIDTH));
  const placed: Array<Array<[number, number]>> = Array.from({ length: MILESTONE_LABEL_ROWS }, () => []);
  const overlap = (row: number, [from, to]: [number, number]) =>
    placed[row].reduce((total, [a, b]) => total + Math.max(0, Math.min(b, to + LABEL_GAP) - Math.max(a, from - LABEL_GAP)), 0);

  return Array.from(namesByYear)
    .sort(([a], [b]) => a - b)
    .map(([year, names]) => {
      const fullText = names.join(', ');
      const text = fullText.length > maxChars ? `${fullText.slice(0, maxChars - 1).trimEnd()}…` : fullText;
      const x = plotLeft + years.indexOf(year) * step;
      const textWidth = text.length * LABEL_CHAR_WIDTH;
      const leftOfLine = x + LABEL_OFFSET + textWidth > plotLeft + width;
      const span: [number, number] = leftOfLine
        ? [x - LABEL_OFFSET - textWidth, x - LABEL_OFFSET]
        : [x + LABEL_OFFSET, x + LABEL_OFFSET + textWidth];
      const free = placed.findIndex((_, r) => overlap(r, span) === 0);
      if (free === -1) return { year, text, fullText, leftOfLine };
      placed[free].push(span);
      return { year, text, fullText, row: free, leftOfLine };
    });
};

/** A milestone's name, next to its line, in its row. */
const MilestoneLabel = ({
  viewBox,
  marker,
}: {
  viewBox?: { x: number; y: number };
  marker: MilestoneMarker;
}) =>
  viewBox && marker.row !== undefined ? (
    <text
      x={viewBox.x + (marker.leftOfLine ? -LABEL_OFFSET : LABEL_OFFSET)}
      y={viewBox.y + 14 + LABEL_ROW_HEIGHT * (marker.row + 1)}
      textAnchor={marker.leftOfLine ? 'end' : 'start'}
      fill={MILESTONE_COLOR}
      fontSize={12}
    >
      {marker.text !== marker.fullText && <title>{marker.fullText}</title>}
      {marker.text}
    </text>
  ) : null;

type RectProps = { x?: number; y?: number; width?: number; height?: number };

/**
 * The shaded ready years, widened by half a year on each side as on the
 * ready-year bars: on a point scale, a single year would have no width.
 */
const PaddedYears = ({ x = 0, y = 0, width = 0, height = 0, step }: RectProps & { step: number }) => (
  <rect
    className="balance-ready-years"
    x={x - step / 2}
    y={y}
    width={width + step}
    height={height}
    fill={READY_RANGE_COLOR}
    fillOpacity={0.12}
  />
);

/** Gives the chart inside it the size ResponsiveContainer passes in. */
const Sized = ({ width = 0, height = 0, chart }: { width?: number; height?: number; chart: (width: number, height: number) => JSX.Element }) =>
  chart(width, height);

// The ready line's and steady-returns path's fixed colors.
const READY_LINE_COLOR = '#198754';
const DETERMINISTIC_COLOR = '#c98500';

// Percentile lines shade from light at the edges to dark at the median, one
// hue so the fan reads as a single spread. Min and max are a recessive gray.
const PERCENTILE_COLORS: Record<string, string> = {
  max: '#adb5bd',
  p90: '#86b6ef',
  p80: '#5598e7',
  p70: '#2a78d6',
  p60: '#1c5cab',
  median: '#104281',
  p40: '#1c5cab',
  p30: '#2a78d6',
  p20: '#5598e7',
  p10: '#86b6ef',
  min: '#adb5bd',
};

/**
 * A short sample of a line's stroke, so tooltip rows can be matched to the
 * chart. The dashed sample uses the steady-returns line's own dash. Solid
 * samples are drawn thicker than their 1px lines on purpose, so the color is
 * easy to see. Without a color it still takes up space, to keep rows
 * aligned. Only ever set visibility to hidden: Recharts hides the whole
 * tooltip with visibility, and a child set to visible would show through it.
 */
const LineSwatch = ({ color, dashed }: { color?: string, dashed?: boolean }) => (
  <svg width="16" height="8" className="me-1" aria-hidden="true" style={color ? undefined : { visibility: 'hidden' }}>
    <line x1="0" y1="4" x2="16" y2="4" stroke={color} strokeWidth={dashed ? 2 : 3} strokeDasharray={dashed ? '6 4' : undefined} />
  </svg>
);

const PERCENTILE_ROWS: Array<[keyof Percentiles, string]> = [
  ['max', 'Max'],
  ['p90', '90th percentile'],
  ['p80', '80th percentile'],
  ['p70', '70th percentile'],
  ['p60', '60th percentile'],
  ['median', 'Median'],
  ['p40', '40th percentile'],
  ['p30', '30th percentile'],
  ['p20', '20th percentile'],
  ['p10', '10th percentile'],
  ['min', 'Min'],
];

/**
 * The series drawn as lines, which are also the tooltip rows that get a color
 * key: only the steady-returns path when it's shown alone, otherwise every
 * series except min and max when those are excluded.
 */
export const visibleLineKeysFor = (
  seriesKeys: string[],
  options: { excludeMinMax: boolean; onlyShowDeterministicLine: boolean }
): string[] =>
  seriesKeys.filter((key) => {
    if (options.onlyShowDeterministicLine) return key === 'deterministic';
    return !options.excludeMinMax || (key !== 'max' && key !== 'min');
  });

export const CustomTooltip = (props: {
  label?: string,
  tooltipData: TooltipData,
  readyLineLabel?: string,
  readyLineLastYear?: number,
  /** Colors of the lines drawn on the chart, by data key. Rows without one get no swatch. */
  lineColors?: Record<string, string>,
}) => {
  const { tooltipData, label, readyLineLabel, readyLineLastYear, lineColors = {} } = props;

  const tooltipYearData = label ? (tooltipData[label] as PercentilesChartData) : null;
  if (!tooltipYearData) return null;

  const pastReadyLine =
    readyLineLabel !== undefined &&
    readyLineLastYear !== undefined &&
    Number(label) > readyLineLastYear;

  return (
    <div className="bg-white border rounded shadow-sm px-2 py-1 small">
      <p className="mb-1"><strong>Year: {label}</strong></p>
      {tooltipYearData.readyLine !== undefined && (
        <p className="mb-0"><LineSwatch color={READY_LINE_COLOR} />{readyLineLabel}: {compactDollarFormatter(tooltipYearData.readyLine)}</p>
      )}
      {pastReadyLine && (
        <p className="mb-0 text-muted">Ready line: not shown after planned retirement</p>
      )}
      {tooltipYearData.deterministic !== undefined && (
        <p className="mb-0"><LineSwatch color={lineColors.deterministic} dashed />Steady-returns path: {compactDollarFormatter(tooltipYearData.deterministic)}</p>
      )}
      {PERCENTILE_ROWS.map(([key, rowLabel]) => (
        <p key={key} className="mb-0"><LineSwatch color={lineColors[key]} />{rowLabel}: {compactDollarFormatter(tooltipYearData[key])}</p>
      ))}
    </div>
  );
};

/**
 * One entry per year with every future's balance (series1, series2, ...)
 * and the steady-returns path's (deterministic). Years keep the order they're first
 * seen in: the futures' years, then any only the steady-returns path has. Looked up
 * by year in a Map rather than by scanning the list for every value.
 */
export const collectBalancesByYear = (
  results: MonteCarloResult[],
  deterministicResult: MonteCarloResult | undefined,
  dataKey: 'balance' | 'inflationAdjustedBalance'
): Array<Record<string, number>> => {
  const entriesByYear = new Map<number, Record<string, number>>();
  const entryFor = (year: number) => {
    let entry = entriesByYear.get(year);
    if (!entry) {
      entry = { year };
      entriesByYear.set(year, entry);
    }
    return entry;
  };

  results.forEach((result, index) => {
    result.forEach((yearBalance) => {
      entryFor(yearBalance.year)[`series${index + 1}`] = yearBalance[dataKey];
    });
  });

  deterministicResult?.forEach((yearBalance) => {
    entryFor(yearBalance.year).deterministic = yearBalance[dataKey];
  });

  return Array.from(entriesByYear.values());
};

/** One year's percentiles across the futures, plus the steady-returns path. */
export const toPercentilesEntry = (entry: Record<string, number>): PercentilesChartData => {
  const { year, deterministic, ...series } = entry;

  // A year only the steady-returns path has gets no percentiles, just its value.
  const newEntry = { year } as PercentilesChartData;

  const yearBalances = Object.values(series).sort((a, b) => a - b);
  if (yearBalances.length > 0) {
    newEntry.max = yearBalances[yearBalances.length - 1];
    newEntry.p90 = yearBalances[Math.floor(yearBalances.length * .9)];
    newEntry.p80 = yearBalances[Math.floor(yearBalances.length * .8)];
    newEntry.p70 = yearBalances[Math.floor(yearBalances.length * .7)];
    newEntry.p60 = yearBalances[Math.floor(yearBalances.length * .6)];
    newEntry.median = yearBalances[Math.floor(yearBalances.length * .5)];
    newEntry.p40 = yearBalances[Math.floor(yearBalances.length * .4)];
    newEntry.p30 = yearBalances[Math.floor(yearBalances.length * .3)];
    newEntry.p20 = yearBalances[Math.floor(yearBalances.length * .2)];
    newEntry.p10 = yearBalances[Math.floor(yearBalances.length * .1)];
    newEntry.min = yearBalances[0];
  }

  if (deterministic !== undefined) {
    newEntry.deterministic = deterministic;
  }

  return newEntry;
};

const MonteCarloGraph = (props: { results: MonteCarloResult[], deterministicResult?: MonteCarloResult, inflationAdjusted: boolean, onlyShowPercentiles: boolean, excludeMinMax: boolean, onlyShowDeterministicLine: boolean, readyLine?: ReadyLineSeries, plannedRetirementYear?: number, retirementLabel?: string, logScale?: boolean, syncId?: string, milestones?: ChartMilestone[], readyRange?: [number, number] }) => {
  const { results, deterministicResult, inflationAdjusted, onlyShowPercentiles, excludeMinMax, onlyShowDeterministicLine, readyLine, plannedRetirementYear, retirementLabel = 'Planned retirement', logScale = false, syncId, milestones = [], readyRange } = props;

  const yearEntries = useMemo(
    () => collectBalancesByYear(results, deterministicResult, inflationAdjusted ? 'inflationAdjustedBalance' : 'balance'),
    [results, deterministicResult, inflationAdjusted]
  );
  const percentileChartData = useMemo(
    () => (onlyShowPercentiles ? yearEntries.map(toPercentilesEntry) : undefined),
    [yearEntries, onlyShowPercentiles]
  );
  const balanceChartData: Array<Record<string, number>> = percentileChartData ?? yearEntries;
  // What's drawn. On a log scale, values below the floor are raised to it.
  const plottedBalances = useMemo(
    () => (logScale ? clampForLogScale(balanceChartData) : balanceChartData),
    [balanceChartData, logScale]
  );

  // Everything expensive is computed from the balances, which don't depend on
  // the ready line, so dragging the success-rate slider only does cheap
  // per-year work below.
  const chartData = useMemo(() => {
    const merged = mergeReadyLine(plottedBalances as PercentilesChartData[], readyLine);
    if (!logScale) return merged;
    return merged.map((entry) =>
      entry.readyLine !== undefined && entry.readyLine < LOG_SCALE_FLOOR
        ? { ...entry, readyLine: LOG_SCALE_FLOOR }
        : entry
    );
  }, [plottedBalances, readyLine, logScale]);
  // The ready line's real values, for the tooltip.
  const readyLineByYear = useMemo(
    () => mergeReadyLine(balanceChartData.map(({ year }) => ({ year: year as number })), readyLine),
    [balanceChartData, readyLine]
  );

  const baseTooltipData = useMemo(
    () => computeBaseTooltipData(
      percentileChartData ? { percentiles: percentileChartData } : { series: yearEntries }
    ),
    [percentileChartData, yearEntries]
  );

  const tooltipData = useMemo(
    () => mergeTooltipReadyLine(baseTooltipData, readyLineByYear),
    [baseTooltipData, readyLineByYear]
  );

  const { year: _, readyLine: __, ...yearsSeries } = chartData.length > 0 ? chartData[0] : { year: null, readyLine: undefined };
  const readyLinePoints = chartData.filter((entry) => entry.readyLine !== undefined).length;

  // Each future gets a random color, picked once per set of results so
  // re-renders (like dragging the confidence slider) don't change them.
  const seriesColors = useMemo(() => {
    const colors: Record<string, string> = {};
    Object.keys(balanceChartData[0] ?? {}).forEach((key) => {
      colors[key] = key === 'deterministic'
        ? DETERMINISTIC_COLOR
        : PERCENTILE_COLORS[key] ?? generateContrastingHexCode();
    });
    return colors;
  }, [balanceChartData]);

  const visibleLineKeys = visibleLineKeysFor(Object.keys(yearsSeries), { excludeMinMax, onlyShowDeterministicLine });
  const visibleLineKeysId = visibleLineKeys.join(',');

  // Only the lines actually drawn get a swatch in the tooltip. With every
  // future drawn, that's just the steady-returns path: the percentiles aren't lines.
  const visibleLineColors = useMemo(() => {
    const colors: Record<string, string> = {};
    visibleLineKeysId.split(',').forEach((key) => {
      if (seriesColors[key]) colors[key] = seriesColors[key];
    });
    return colors;
  }, [visibleLineKeysId, seriesColors]);

  const tooltip = useMemo(
    () => (
      <CustomTooltip
        tooltipData={tooltipData}
        readyLineLabel={readyLine?.label}
        readyLineLastYear={readyLine?.lastYear}
        lineColors={visibleLineColors}
      />
    ),
    [tooltipData, readyLine?.label, readyLine?.lastYear, visibleLineColors]
  );

  // The y-axis only needs the lowest and highest visible values, so find each
  // year's once per set of results rather than scanning every line on each
  // slider move.
  const yearExtents = useMemo(
    () => computeYearExtents(plottedBalances, { excludeMinMax, onlyShowDeterministicLine }),
    [plottedBalances, excludeMinMax, onlyShowDeterministicLine]
  );

  const visibleYValues = useMemo(
    () => visibleYValuesFor(chartData, yearExtents, { logScale }),
    [chartData, yearExtents, logScale]
  );

  const showPlannedRetirement =
    plannedRetirementYear !== undefined &&
    chartData.some((entry) => entry.year === plannedRetirementYear);
  const chartYears = useMemo(() => chartData.map((entry) => entry.year), [chartData]);
  const showReadyRange =
    readyRange !== undefined && readyRange[0] <= readyRange[1] && readyRange.every((year) => chartYears.includes(year));

  const [linearYTicks, linearDomain] = useNiceRechartsTicks(
    visibleYValues,
    5,
    {
      requiredPaddingRate: 0,
      allowableTickIntervalsPerOrderOfMagnitude: [1, 2, 2.5, 3, 4, 5, 6, 7, 8, 9],
    }
  );
  const logTicks = useMemo(() => (logScale ? logScaleTicks(visibleYValues) : undefined), [logScale, visibleYValues]);
  const [customYTicks, customDomain] = logTicks ?? [linearYTicks, linearDomain];

  const yTickFormatter = useMemo(
    () => (customYTicks ? axisDollarFormatter(customYTicks) : compactDollarFormatter),
    [customYTicks]
  );

  return (
    <ResponsiveContainer width={CHART_CONTAINER_WIDTH} height={550} debounce={100}>
      <Sized chart={(width, height) => {
        const markers = milestoneMarkers(milestones, chartYears, width);
        const step = chartYears.length > 1 ? plotWidth(width) / (chartYears.length - 1) : 0;
        return (
          <LineChart
            width={width}
            height={height}
            key={`${inflationAdjusted ? 'inflationAdjusted' : 'notInflationAdjusted'}${logScale ? 'log' : 'linear'}${results.length > 0 ? results[0].at(-1)?.balance : null}`}
            data={chartData}
            syncId={syncId}
            syncMethod="value"
            margin={{ top: 5, ...CHART_SIDE_MARGINS, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="year" />
            <YAxis
              ticks={customYTicks} domain={customDomain}
              scale={logScale ? 'log' : 'auto'}
              tickFormatter={logScale ? (value: number) => logTickLabel(value) : yTickFormatter}
              width={CHART_Y_AXIS_WIDTH}
              allowDataOverflow={true}
            />
            {showReadyRange && (
              // Where the middle half of futures are ready, as on the ready-year bars.
              <ReferenceArea
                x1={readyRange![0]}
                x2={readyRange![1]}
                shape={(shapeProps: RectProps) => <PaddedYears {...shapeProps} step={step} />}
              />
            )}
            <Tooltip content={tooltip} />
            {visibleLineKeys.map((key, index) => (
              <Line
                type="monotone"
                dataKey={key}
                stroke={seriesColors[key]}
                strokeDasharray={key === 'deterministic' ? '6 4' : undefined}
                strokeWidth={key === 'deterministic' || key === 'median' ? 2 : 1}
                key={index}
                isAnimationActive={false}
                dot={false}
              />
            ))}
            {showPlannedRetirement && (
              <ReferenceLine
                x={plannedRetirementYear}
                stroke="#6c757d"
                strokeDasharray="4 4"
                label={{ value: retirementLabel, position: 'insideTopLeft', fill: '#6c757d' }}
              />
            )}
            {markers.map((marker) => (
              <ReferenceLine
                key={`milestone-${marker.year}`}
                x={marker.year}
                stroke={MILESTONE_COLOR}
                strokeDasharray="2 3"
                label={<MilestoneLabel marker={marker} />}
              />
            ))}
            {readyLinePoints > 0 && (
              <Line
                type="monotone"
                dataKey="readyLine"
                name={readyLine?.label}
                stroke={READY_LINE_COLOR}
                strokeWidth={3}
                key="readyLine"
                isAnimationActive={false}
                // A line needs two points; with only one visible (retiring next
                // year), draw a dot so it doesn't silently disappear.
                dot={readyLinePoints === 1 ? { r: 5, fill: READY_LINE_COLOR, stroke: READY_LINE_COLOR } : false}
              />
            )}
          </LineChart>
        );
      }} />
    </ResponsiveContainer>
  )
}

const roundDownToNearest = (num: number, interval: number) => Math.floor(num / interval) * interval;

type Domain = [number, number] | undefined;
type Ticks = number[] | undefined;

const useNiceRechartsTicks = (
  values: number[],
  numTicks: number,
  {
    requiredPaddingRate = 0.1,
    allowableTickIntervalsPerOrderOfMagnitude = [1, 2.5, 5],
    requireWholeNumberTicks = true,
  } = {},
): [Ticks, Domain] => {
  numTicks = Math.max(2, numTicks);

  const [ticks, domain] = useMemo(() => {
    let minValue = getMin(values);
    if (isNaN(minValue)) minValue = 0;
    minValue = Math.max(minValue, 0);
    let maxValue = getMax(values);
    if (isNaN(maxValue)) maxValue = 1000;

    const rawStepSize = Math.max(1, (maxValue - minValue) / (numTicks - 1));

    const rawOrderOfMagnitude = 10 ** Math.floor(Math.log10(rawStepSize));

    for (
      let orderOfMagnitude = rawOrderOfMagnitude;
      orderOfMagnitude <= rawOrderOfMagnitude * 10000;
      orderOfMagnitude *= 10
    ) {
      for (const interval of allowableTickIntervalsPerOrderOfMagnitude) {
        const stepSize = interval * orderOfMagnitude;

        if (requireWholeNumberTicks && stepSize % 1 !== 0) continue;

        const range = stepSize * (numTicks - 1);
        const requiredPadding = requiredPaddingRate * range;

        let minTick = roundDownToNearest(minValue - requiredPadding, stepSize);
        if (minValue >= 0 && minTick < 0) minTick = 0;

        const maxTick = minTick + range;

        if (maxTick >= maxValue + requiredPadding) {
          const ticks = Array.from({ length: numTicks }, (_, i) => minTick + stepSize * i);
          const domain = [ticks[0], ticks[ticks.length - 1]] as Domain;

          return [ticks, domain];
        }
      }
    }

    return [undefined, undefined];
  }, [values, numTicks, requiredPaddingRate, allowableTickIntervalsPerOrderOfMagnitude, requireWholeNumberTicks])

  return [ticks, domain];
};

const generateContrastingHexCode = () => {
  let maxCompositeValue = 500;
  let rgb = [1,1,1];

  do {
    rgb = rgb.map(() => Math.floor(Math.random() * 256))
  } while (rgb.reduce((acc, val) => acc + val, 0) > maxCompositeValue);

  return '#' + rgb.map(x => {
    const hex = x.toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  }).join('');
}

const getMax = (arr: number[]) => {
  // Apparently Math.max hits a call stack size exceeded error when the array gets too big
  let len = arr.length;
  let max = -Infinity;

  while (len--) {
      max = arr[len] > max ? arr[len] : max;
  }
  return max;
}

const getMin = (arr: number[]) => {
  // Apparently Math.min hits a call stack size exceeded error when the array gets too big
  let len = arr.length;
  let min = Infinity;

  while (len--) {
      min = arr[len] < min ? arr[len] : min;
  }
  return min;
}

export default MonteCarloGraph;