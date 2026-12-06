import { Card, Col, Form, Row } from "react-bootstrap";
import { useEffect, useMemo, useState } from "react";
import MonteCarloGraph, { ReadyLineSeries } from "./MonteCarloGraph";
import SpinnerOverlay from "./SpinnerOverlay";
import ReadyLineSummary, { readyHeadline } from "./ReadyLineSummary";
import ReadyYearsChart from "./ReadyYearsChart";
import { FetcherWithComponents } from "react-router-dom";
import { MonteCarloResponse } from "../calculators/MonteCarlo";
import { moneyLasts } from "../calculators/PlanInputs";
import { wholePercent } from "../resultSummary";
import { byMilestoneDate, milestoneName } from "../calculators/Settings";
import { forcedCause, readyFutures, readyLineAt, readyOutcomes, readyYearHistogram, summarizeReadyYears } from "../calculators/ReadyLine";

/** How long the slider must be still before a slow chart redraws. */
export const SLIDER_SETTLE_MS = 300;

/** Links hovering a year on the balance chart and the ready-year bars. */
const BALANCE_AND_READY_YEARS_SYNC_ID = 'balance-and-ready-years';

/** A success rate as a whole-number percentage, rounded as saved summaries are. */
export const successPercent = (successes: number, total: number) => wholePercent(successes / total);

/**
 * The value once it has stopped changing for delayMs. Covers mouse, touch,
 * and keyboard alike: arrow-key presses keep resetting the wait, just like
 * dragging does.
 */
export const useSettledValue = <T,>(value: T, delayMs: number): T => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
};

const MonteCarloResultsCard = ({
  fetcher,
  confidence,
  setConfidence,
}: {
  fetcher: FetcherWithComponents<any>;
  /** The desired success rate (a percentage), shared with the form. */
  confidence: number;
  setConfidence: (confidence: number) => void;
}) => {
  const response = (fetcher.data as MonteCarloResponse) || null;
  const loading = fetcher.state === 'loading' || fetcher.state === 'submitting';

  const [inflationAdjusted, setInflationAdjusted] = useState(true);
  const [onlyShowPercentiles, setOnlyShowPercentiles] = useState(true);
  // On by default: the max (and min) future sets the y-axis on its own, which
  // flattens the other percentile lines and the ready line near the bottom.
  const [excludeMinMax, setExcludeMinMax] = useState(true);
  const [onlyShowDeterministicLine, setOnlyShowDeterministicLine] = useState(false);
  // Off by default, since a log scale is less familiar. On a linear scale,
  // though, the futures that grow to tens of millions by the end year can
  // flatten everything else, including the ready line, near the bottom.
  const [logScale, setLogScale] = useState(false);
  const readyLineData = response?.readyLine;
  const retiresWhenReady = response?.mode === 'ready' && !!readyLineData;

  // Changing the success rate only replays futures already drawn; nothing is
  // re-sampled. The summary and the slider's label always follow the slider
  // live.
  const readyLine = useMemo(
    () => (readyLineData ? readyLineAt(readyLineData, confidence / 100) : undefined),
    [readyLineData, confidence]
  );
  const liveOutcomes = useMemo(
    () => (readyLineData && readyLine ? readyOutcomes(readyLineData, readyLine) : undefined),
    [readyLineData, readyLine]
  );
  const readySummary = useMemo(
    () => (liveOutcomes ? summarizeReadyYears(liveOutcomes) : undefined),
    [liveOutcomes]
  );
  // The ready-year bars are cheap, so unlike the balance chart they follow
  // the slider live.
  const readyYearBars = useMemo(
    () =>
      retiresWhenReady && readyLineData && liveOutcomes
        ? readyYearHistogram(liveOutcomes, readyLineData.startYear, readyLineData.endYear)
        : undefined,
    [retiresWhenReady, readyLineData, liveOutcomes]
  );

  // The chart uses its own confidence. When it only moves the ready line (a
  // fixed date, percentiles view), a redraw takes tens of milliseconds, so it
  // follows the slider live. Otherwise it waits until the slider has been
  // still for SLIDER_SETTLE_MS: with every future drawn each redraw takes
  // about 25 seconds, and retiring when ready re-runs every future. Everything
  // that feeds the chart reads only chartConfidence; reading the live value
  // anywhere below would make it redraw on every step again.
  const settledConfidence = useSettledValue(confidence, SLIDER_SETTLE_MS);
  const chartFollowsLive = onlyShowPercentiles && !retiresWhenReady;
  const chartConfidence = chartFollowsLive ? confidence : settledConfidence;
  // Faded while it still shows an older success rate than the slider, so the
  // wait reads as on purpose.
  const chartIsBehind = chartConfidence !== confidence;

  // Retiring when ready, the futures themselves depend on the confidence.
  const chartFutures = useMemo(() => {
    if (!response) return undefined;
    if (!retiresWhenReady || !readyLineData || chartConfidence === response.confidence) {
      return { results: response.results, deterministicResult: response.deterministicResult };
    }
    return readyFutures(readyLineData, readyLineAt(readyLineData, chartConfidence / 100));
  }, [response, retiresWhenReady, readyLineData, chartConfidence]);
  const results = useMemo(() => chartFutures?.results ?? [], [chartFutures]);
  const deterministicResult = chartFutures?.deterministicResult;

  const chartSummary = useMemo(
    () =>
      retiresWhenReady && readyLineData
        ? summarizeReadyYears(readyOutcomes(readyLineData, readyLineAt(readyLineData, chartConfidence / 100)))
        : undefined,
    [retiresWhenReady, readyLineData, chartConfidence]
  );

  const readyLineSeries = useMemo((): ReadyLineSeries | undefined => {
    // The line is in today's dollars, so it only lines up with adjusted balances.
    if (!readyLineData || !inflationAdjusted) return undefined;
    return {
      // Retiring at the end of the end year needs nothing more, so the line
      // ends at $0 there instead of a year before the chart's edge.
      values: [...readyLineAt(readyLineData, chartConfidence / 100), 0],
      startYear: readyLineData.startYear,
      // Futures that retire on a fixed date are all retired after it, so the
      // line stops there. Retiring when ready, futures retire in different
      // years, so the line runs to the end year: for a future that has
      // already retired, it shows the balance needed to stay retired.
      lastYear: retiresWhenReady ? undefined : readyLineData.plannedRetirement?.getUTCFullYear(),
      label: `Ready line (${chartConfidence}%)`,
    };
  }, [readyLineData, inflationAdjusted, retiresWhenReady, chartConfidence]);

  // Retiring when ready, the years where the middle half of futures are ready.
  const readyRange = useMemo((): [number, number] | undefined => {
    const { p25, p75 } = chartSummary ?? {};
    return retiresWhenReady && p25 !== undefined && p75 !== undefined ? [p25, p75] : undefined;
  }, [retiresWhenReady, chartSummary]);

  const graph = useMemo(() => (
    <MonteCarloGraph
      results={results}
      deterministicResult={deterministicResult}
      inflationAdjusted={inflationAdjusted}
      onlyShowPercentiles={onlyShowPercentiles}
      excludeMinMax={excludeMinMax}
      onlyShowDeterministicLine={onlyShowDeterministicLine}
      readyLine={readyLineSeries}
      plannedRetirementYear={
        retiresWhenReady ? chartSummary?.median : readyLineData?.plannedRetirement?.getUTCFullYear()
      }
      retirementLabel={retiresWhenReady ? 'Typically ready' : undefined}
      logScale={logScale}
      syncId={retiresWhenReady ? BALANCE_AND_READY_YEARS_SYNC_ID : undefined}
      milestones={response?.milestones}
      readyRange={readyRange}
    />
  ), [results, deterministicResult, inflationAdjusted, onlyShowPercentiles, excludeMinMax, onlyShowDeterministicLine, readyLineSeries, retiresWhenReady, chartSummary, readyLineData, logScale, response?.milestones, readyRange]);

  if (!response || response.results.length === 0) return null;

  // Every milestone on the chart, by date: on a phone, some lines have no room for a label.
  const chartMilestones = (response.milestones ?? [])
    .filter(({ year }) => year >= response.startYear && year <= response.endYear)
    .sort(byMilestoneDate);
  const markerNote = [
    readyRange && 'The shaded years are where the middle half of these futures are ready.',
    chartMilestones.length > 0 &&
      `Purple dotted lines are your milestones: ${chartMilestones
        .map(({ name, year }) => `${milestoneName(name)} (${year})`)
        .join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const workEndYear = readyLineData?.workEnd?.getUTCFullYear();
  const cause = readyLineData && forcedCause(readyLineData);
  // With a fixed date, the success rate is for the plan as entered.
  const planResults = response.results;
  const successes = planResults.filter(moneyLasts);

  return (
    <Card border="secondary" className="m-2 bg-light">
      <Card.Header>
        <h3 className="my-1">
          {retiresWhenReady && readySummary && readyLineData
            ? readyHeadline(readySummary, readyLineData.endYear, workEndYear, cause)
            : `Your simulation succeeded ${successes.length}/${planResults.length} times (${successPercent(successes.length, planResults.length)}%)`}
        </h3>
      </Card.Header>
      <Card.Body>
        {readyLineData && readySummary && (
          <ReadyLineSummary
            mode={retiresWhenReady ? 'ready' : 'date'}
            summary={readySummary}
            endYear={readyLineData.endYear}
            workEndYear={workEndYear}
            forcedCause={cause}
            plannedRetirement={readyLineData.plannedRetirement}
            confidence={confidence}
            setConfidence={setConfidence}
            chartWaitsForSlider={!chartFollowsLive}
          />
        )}
        {/* Right under the summary it pictures, above the balance chart's own
            switches. */}
        {readyYearBars && readySummary && readyLineData && (
          <ReadyYearsChart
            bars={readyYearBars}
            summary={readySummary}
            endYear={readyLineData.endYear}
            workEndYear={workEndYear}
            syncId={BALANCE_AND_READY_YEARS_SYNC_ID}
          />
        )}
        {
          inflationAdjusted ? (
            <h5>All data in graph adjusts for inflation and dollars shown are adjusted to today's dollars.</h5>
          ) : (
            <h5>All data in graph include inflation increases and dollars shown are <strong>not</strong> adjusted to today's dollars.</h5>
          )
        }
        <Row>
          <Col xs="auto">
            <Form.Group>
              <Form.Check
                type="switch"
                label="Adjust for inflation?"
                id="inflation_adjusted"
                checked={inflationAdjusted}
                onChange={(e) => setInflationAdjusted(e.target.checked)}
              />
              {readyLineData && !inflationAdjusted && (
                <Form.Text>(Turn this on to see the ready line)</Form.Text>
              )}
            </Form.Group>
          </Col>
          <Col xs="auto">
            <Form.Group>
              <Form.Check
                type="switch"
                label="Log scale?"
                id="log_scale"
                checked={logScale}
                onChange={(e) => setLogScale(e.target.checked)}
              />
              <Form.Text>
                {logScale
                  ? '(Fits small and huge balances; below $1,000 shows at the bottom)'
                  : '(Turn on if the ready line is squashed at the bottom)'}
              </Form.Text>
            </Form.Group>
          </Col>
          <Col xs="auto">
            <Form.Group>
              <Form.Check
                type="switch"
                label="Only show percentiles?"
                id="only_show_percentiles"
                checked={onlyShowPercentiles}
                onChange={(e) => setOnlyShowPercentiles(e.target.checked)}
                disabled={onlyShowDeterministicLine}
              />
              <Form.Text>(This will speed up and simplify the graph)</Form.Text>
            </Form.Group>
          </Col>
          <Col xs="auto">
            <Form.Group>
              <Form.Check
                type="switch"
                label="Exclude min/max from graph?"
                id="exclude_min_max"
                checked={excludeMinMax}
                onChange={(e) => setExcludeMinMax(e.target.checked)}
                disabled={!onlyShowPercentiles || onlyShowDeterministicLine}
              />
              <Form.Text>(Still shows the other percentile lines)</Form.Text>
            </Form.Group>
          </Col>
          <Col xs="auto">
            <Form.Group>
              <Form.Check
                type="switch"
                label="Only show steady-returns path?"
                id="only_show_deterministic_line"
                checked={onlyShowDeterministicLine}
                onChange={(e) => setOnlyShowDeterministicLine(e.target.checked)}
                disabled={!deterministicResult}
              />
              <Form.Text>
                (Every year gets exactly the average return and inflation, with no ups and downs (no volatility; standard deviation treated as 0). It usually ends above the median, since real swings drag down growth.)
              </Form.Text>
            </Form.Group>
          </Col>
        </Row>

        <SpinnerOverlay loading={loading}>
          <div
            data-testid="balance-chart"
            aria-busy={chartIsBehind}
            style={{ opacity: chartIsBehind ? 0.5 : 1, transition: 'opacity 150ms' }}
          >
            {graph}
          </div>
        </SpinnerOverlay>
        {markerNote && <p className="text-muted small mb-0">{markerNote}</p>}
      </Card.Body>
    </Card>
  )
};

export default MonteCarloResultsCard;
