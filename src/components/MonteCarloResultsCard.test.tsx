import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MonteCarloForm from './MonteCarloForm';
import MonteCarloResultsCard, { successPercent } from './MonteCarloResultsCard';
import { AssetClass, Inflation, Job } from '../calculators/PlanInputs';
import { MonteCarloResponse, SimulationMode, simulatePlan } from '../calculators/MonteCarlo';

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(global as any).ResizeObserver = ResizeObserverStub;

const startYear = new Date().getFullYear() + 1;
const plan = (mode: SimulationMode, endDate = '') => ({
  startingBalance: 200000,
  monthlyExpenses: -3000,
  jobs: [
    new Job({
      name: '',
      postTaxAnnualIncome: '70000',
      adjustForInflation: 'on',
      startDate: '',
      endDate,
      atRetirement: 'stops',
    }),
  ],
  lifeEvents: [],
  assetClasses: [
    new AssetClass({
      name: 'Stocks',
      allocationPercentage: 100,
      averageAnnualReturnPercentage: 7,
      standardDeviationPercentage: 15,
    }),
  ],
  inflation: new Inflation({ averageAnnualReturnPercentage: 2.5, standardDeviationPercentage: 1 }),
  startYear,
  endYear: startYear + 40,
  mode,
  confidence: 90,
  plannedRetirement: mode === 'date' ? new Date(`${startYear + 12}-07-01`) : undefined,
  futures: 20,
  sequences: 50,
});

// The page shares the desired success rate between the form and the
// results; this stands in for it.
const CardWithSuccessRate = ({ data }: { data: MonteCarloResponse }) => {
  const [confidence, setConfidence] = useState(90);
  return (
    <MonteCarloResultsCard
      fetcher={{ data, state: 'idle' } as any}
      confidence={confidence}
      setConfidence={setConfidence}
    />
  );
};

const renderCard = (mode: SimulationMode, endDate?: string) =>
  render(<CardWithSuccessRate data={simulatePlan(plan(mode, endDate))} />);

describe('MonteCarloResultsCard', () => {
  test('retiring when ready leads with the typical ready year and how often the money lasts', () => {
    renderCard('ready');

    expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(
      /^You'd typically be ready to retire by the end of \d{4}$/
    );
    expect(screen.getByText(/the money lasts in/)).toBeInTheDocument();
    expect(screen.queryByText(/Your simulation succeeded/)).not.toBeInTheDocument();
  });

  test('a fixed date leads with the success rate, as before', () => {
    renderCard('date');

    expect(screen.getByText(/^Your simulation succeeded \d+\/20 times \(\d+%\)$/)).toBeInTheDocument();
    expect(screen.getByText('When you could retire')).toBeInTheDocument();
    expect(screen.getByText(/assumes you retire on July 1/)).toBeInTheDocument();
  });

  test('there is no separate keep-working view any more', () => {
    renderCard('date');
    expect(screen.queryByLabelText('Keep working until ready')).not.toBeInTheDocument();
  });

  test('the slider and the form field are one setting', () => {
    const Page = () => {
      const [confidence, setConfidence] = useState(90);
      return (
        <form id="monte-carlo-form">
          <MonteCarloForm fetcher={{ state: 'idle' } as any} confidence={confidence} setConfidence={setConfidence} />
          <MonteCarloResultsCard
            fetcher={{ data: simulatePlan(plan('ready')), state: 'idle' } as any}
            confidence={confidence}
            setConfidence={setConfidence}
          />
        </form>
      );
    };
    render(<Page />);
    const field = screen.getByLabelText('Desired success rate');
    const slider = screen.getByLabelText(/Desired success rate: /);

    fireEvent.change(slider, { target: { value: '75' } });
    expect(field).toHaveValue(75);

    fireEvent.change(field, { target: { value: '82' } });
    expect(slider).toHaveValue('82');
    expect(screen.getByText('Desired success rate: 82%')).toBeInTheDocument();
  });

  test('retiring when ready shows when the futures are ready, above the balance chart', () => {
    renderCard('ready');
    const heading = screen.getByText('When these futures are ready to retire');
    const balanceSwitch = screen.getByLabelText('Adjust for inflation?');
    expect(heading.compareDocumentPosition(balanceSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('a fixed date has no ready-year chart', () => {
    renderCard('date');
    expect(screen.queryByText('When these futures are ready to retire')).not.toBeInTheDocument();
  });

  test('the ready line needs the inflation-adjusted view', () => {
    renderCard('ready');
    fireEvent.click(screen.getByLabelText('Adjust for inflation?'));

    expect(screen.getByText('(Turn this on to see the ready line)')).toBeInTheDocument();
  });

  test('says what the shaded years and the milestone lines on the balance chart are', () => {
    const data = simulatePlan(plan('ready'));
    render(<CardWithSuccessRate data={{ ...data, milestones: [{ name: 'Kids start college', date: `${startYear + 5}-09-01`, year: startYear + 5 }] }} />);
    expect(
      screen.getByText(
        `The shaded years are where the middle half of these futures are ready. Purple dotted lines are your milestones: Kids start college (${startYear + 5}).`
      )
    ).toBeInTheDocument();
  });

  test('a fixed date with a milestone on the chart names only the milestone lines', () => {
    const data = simulatePlan(plan('date'));
    render(<CardWithSuccessRate data={{ ...data, milestones: [{ name: ' ', date: `${startYear + 2}-01-01`, year: startYear + 2 }] }} />);
    expect(
      screen.getByText(`Purple dotted lines are your milestones: Unnamed milestone (${startYear + 2}).`)
    ).toBeInTheDocument();
  });

  test('retiring when ready with no milestones names only the shaded years', () => {
    renderCard('ready');
    expect(
      screen.getByText('The shaded years are where the middle half of these futures are ready.')
    ).toBeInTheDocument();
  });

  test('a fixed date has no shaded years, and milestones off the chart get no note', () => {
    const data = simulatePlan(plan('date'));
    render(<CardWithSuccessRate data={{ ...data, milestones: [{ name: 'Too late', date: `${startYear + 100}-01-01`, year: startYear + 100 }] }} />);
    expect(screen.queryByText(/shaded years are where/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Purple dotted lines/)).not.toBeInTheDocument();
  });

  test('futures forced out by "No later than" say so, not that work income ended', () => {
    // As parsePlanInputs submits it: the job ends by the "No later than"
    // date, which is kept so the results can name it.
    const noLaterThan = `${startYear + 3}-01-01`;
    const data = simulatePlan({ ...plan('ready', noLaterThan), noLaterThan: new Date(noLaterThan) });
    render(<CardWithSuccessRate data={data} />);

    expect(screen.getAllByText(/your "No later than" date in/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/when your work income ends/)).not.toBeInTheDocument();
  });
});

describe('successPercent', () => {
  test('rounds to a whole number', () => {
    expect(successPercent(8379, 10000)).toBe(84);
    expect(successPercent(10000, 10000)).toBe(100);
    expect(successPercent(0, 10000)).toBe(0);
  });

  test('shows 99% while some runs failed and 1% while some succeeded', () => {
    expect(successPercent(9995, 10000)).toBe(99);
    expect(successPercent(4, 1000)).toBe(1);
  });
});
