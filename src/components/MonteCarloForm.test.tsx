/* eslint-disable testing-library/no-container, testing-library/no-node-access --
   These tests check what the form submits and exports, which is keyed by each
   field's name attribute (the same names parseJobs reads), so they select
   fields by name rather than by label or role. */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MonteCarloForm, { axisDollarFormatter, compactDollarFormatter } from './MonteCarloForm';
import { JOB_FIELD_NAMES, parseJobs, simulationStartYear } from '../calculators/MonteCarlo';
import { STORAGE_KEY } from '../savedScenarios';
import { settingsFingerprint } from '../resultSummary';

// The page wraps the form in <fetcher.Form id="monte-carlo-form">; a plain
// form with that id is enough for these tests.
// The page shares the desired success rate between the form and the
// results; this stands in for it.
const FormWithSuccessRate = ({ submit }: { submit?: jest.Mock }) => {
  const [confidence, setConfidence] = useState(90);
  return (
    <MonteCarloForm fetcher={{ state: 'idle', submit } as any} confidence={confidence} setConfidence={setConfidence} />
  );
};

const renderForm = () => {
  const submit = jest.fn();
  const { container, unmount } = render(
    <form id="monte-carlo-form">
      <FormWithSuccessRate submit={submit} />
    </form>
  );
  const form = container.querySelector('form') as HTMLFormElement;
  const all = (field: string) =>
    Array.from(form.querySelectorAll<HTMLInputElement & HTMLSelectElement>(`[name="jobs[][${field}]"]`));
  return { form, all, submit, unmount };
};

// jsdom has no object URLs; capture the exported file instead.
const captureExport = () => {
  let exported: Blob | undefined;
  (URL as any).createObjectURL = jest.fn((blob: Blob) => {
    exported = blob;
    return 'blob:settings';
  });
  (URL as any).revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return () =>
    new Promise<any>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(JSON.parse(String(reader.result)));
      reader.readAsText(exported as Blob);
    });
};

const ends = () => screen.getAllByLabelText('Ends') as HTMLSelectElement[];

const importSettings = (form: HTMLFormElement, settings: object) => {
  const input = form.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([JSON.stringify(settings)], 'scenario.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
};

afterEach(() => {
  jest.restoreAllMocks();
  window.localStorage.clear();
});

describe('MonteCarloForm and parseJobs', () => {
  test('starts with a balance and expenses filled in, so a first run draws a real chart', () => {
    const { form } = renderForm();
    const data = new FormData(form);
    expect(data.get('startingBalance')).toBe('1000000');
    expect(data.get('monthlyExpenses')).toBe('-4000');
  });

  test('each inflation switch stays with its own job in the submitted form', () => {
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '60000' } });
    fireEvent.change(all('postTaxAnnualIncome')[1], { target: { value: '25000' } });

    // Turn off the first job's switch: the browser then leaves it out of the
    // form data entirely, which used to shift the second job's setting.
    fireEvent.click(all('adjustForInflation')[0]);

    const jobs = parseJobs(new FormData(form));
    expect(jobs.map((job) => job.postTaxAnnualIncome)).toEqual([60000, 25000]);
    expect(jobs.map((job) => job.adjustForInflation)).toEqual([false, true]);
  });
});

describe('MonteCarloForm income buttons and warning', () => {
  test('"Add job" adds a row that ends at Retirement; "Add other income" one that does not end', () => {
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    fireEvent.click(screen.getByText('Add other income (Social Security, pension, rent)'));

    expect(new FormData(form).getAll('jobs[][endKind]')).toEqual(['retirement', 'retirement', 'never']);
    const names = Array.from(form.querySelectorAll<HTMLInputElement>('[name="jobs[][name]"]'));
    expect(names.map((input) => input.placeholder)).toEqual(['Job name', 'Job name', 'Social Security']);
  });

  // A start year after the plan's first year.
  const laterYear = simulationStartYear() + 31;

  test('warns when income that starts later ends at Retirement, until it does not end', () => {
    const { all } = renderForm();
    const warning = new RegExp(`This income ends when you retire\\. In futures that retire before ${laterYear}, it never pays`);
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '30000' } });
    fireEvent.change(all('startDate')[0], { target: { value: `${laterYear}-01-01` } });
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.change(ends()[0], { target: { value: 'never' } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  test('on a date: warns only when retirement is not after the start', () => {
    const { all } = renderForm();
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '30000' } });
    fireEvent.change(all('startDate')[0], { target: { value: `${laterYear}-01-01` } });
    fireEvent.click(screen.getByLabelText('On a date:'));
    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: `${laterYear - 5}-06-30` } });
    expect(
      screen.getByText(new RegExp(`retire on June 30, ${laterYear - 5}, before it starts, so it never pays`))
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: `${laterYear + 5}-01-01` } });
    expect(screen.queryByText(/never pays/)).not.toBeInTheDocument();
  });

  test('when ready: warns when the "No later than" date is not after the start', () => {
    const { all } = renderForm();
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '30000' } });
    fireEvent.change(all('startDate')[0], { target: { value: `${laterYear}-01-01` } });
    fireEvent.click(screen.getByLabelText('No later than'));
    fireEvent.change(screen.getByLabelText('No later than date'), { target: { value: `${laterYear - 5}-06-30` } });
    const warning = new RegExp(`"No later than" date, June 30, ${laterYear - 5}, before it starts, so it never pays`);
    expect(screen.getByText(warning)).toBeInTheDocument();

    // Not when "No later than" is off.
    fireEvent.click(screen.getByLabelText('No later than'));
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(screen.getByText(new RegExp(`In futures that retire before ${laterYear}`))).toBeInTheDocument();
  });

  test('warns about an imported row too', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    settings.jobs = [
      { ...settings.jobs[0], postTaxAnnualIncome: '30000', startDate: `${laterYear}-01-01`, end: { kind: 'retirement' } },
    ];

    importSettings(form, settings);
    expect(await screen.findByText(new RegExp(`In futures that retire before ${laterYear}, it never pays`))).toBeInTheDocument();
  });
});

describe('MonteCarloForm named milestones', () => {
  const lifeEventDate = () => screen.getByLabelText('Date') as HTMLSelectElement;

  test('rows on a milestone submit its date, and move when it does', () => {
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Add milestone'));
    fireEvent.change(screen.getByLabelText('Milestone 1 name'), { target: { value: 'Kids start college' } });
    fireEvent.change(screen.getByLabelText('Milestone 1 date'), { target: { value: '2035-09-01' } });

    fireEvent.change(ends()[0], { target: { value: 'milestone:m1' } });
    fireEvent.change(lifeEventDate(), { target: { value: 'milestone:m1' } });
    expect(within(ends()[0]).getByRole('option', { selected: true })).toHaveTextContent(
      'Kids start college (September 1, 2035)'
    );
    let data = new FormData(form);
    expect(data.getAll('jobs[][endKind]')).toEqual(['date']);
    expect(data.getAll('jobs[][endDate]')).toEqual(['2035-09-01']);
    expect(data.getAll('life_events[][onKind]')).toEqual(['date']);
    expect(data.getAll('life_events[][date]')).toEqual(['2035-09-01']);

    fireEvent.change(screen.getByLabelText('Milestone 1 date'), { target: { value: '2036-09-01' } });
    data = new FormData(form);
    expect(data.getAll('jobs[][endDate]')).toEqual(['2036-09-01']);
    expect(data.getAll('life_events[][date]')).toEqual(['2036-09-01']);
  });

  test('removing a milestone leaves its rows on its date', () => {
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Add milestone'));
    fireEvent.change(screen.getByLabelText('Milestone 1 date'), { target: { value: '2035-09-01' } });
    fireEvent.change(ends()[0], { target: { value: 'milestone:m1' } });

    fireEvent.change(lifeEventDate(), { target: { value: 'milestone:m1' } });

    fireEvent.click(screen.getByLabelText('Remove milestone 1'));
    expect(screen.queryByLabelText('Milestone 1 date')).not.toBeInTheDocument();
    expect(ends()[0].value).toBe('date');
    expect(lifeEventDate().value).toBe('date');
    const data = new FormData(form);
    expect(data.getAll('jobs[][endDate]')).toEqual(['2035-09-01']);
    expect(data.getAll('life_events[][date]')).toEqual(['2035-09-01']);
  });

  test('a new milestone gets an id no other milestone has', () => {
    renderForm();
    fireEvent.click(screen.getByText('Add milestone'));
    fireEvent.click(screen.getByText('Add milestone'));
    fireEvent.change(screen.getByLabelText('Milestone 2 name'), { target: { value: 'Second' } });
    fireEvent.click(screen.getByLabelText('Remove milestone 1'));
    fireEvent.click(screen.getByText('Add milestone'));
    // "Second" is m2, so the new one can't be m2 too.
    const values = Array.from(ends()[0].options).map((option) => option.value);
    expect(values.filter((value) => value.startsWith('milestone:'))).toEqual(['milestone:m2', 'milestone:m3']);
  });

  test('exports milestones and the rows on them, and imports them back', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Add milestone'));
    fireEvent.change(screen.getByLabelText('Milestone 1 name'), { target: { value: 'Alex retires' } });
    fireEvent.change(screen.getByLabelText('Milestone 1 date'), { target: { value: '2040-07-01' } });
    fireEvent.change(ends()[0], { target: { value: 'milestone:m1' } });
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.milestones).toEqual([{ id: 'm1', name: 'Alex retires', date: '2040-07-01' }]);
    expect(settings.jobs[0].end).toEqual({ kind: 'milestone', id: 'm1' });

    cleanup();
    const { form: fresh } = renderForm();
    importSettings(fresh, settings);
    expect(await screen.findByDisplayValue('Alex retires')).toBeInTheDocument();
    await waitFor(() => expect(ends()[0].value).toBe('milestone:m1'));
    expect(new FormData(fresh).getAll('jobs[][endDate]')).toEqual(['2040-07-01']);
    expect(form).not.toBe(fresh);
  });
});

describe('MonteCarloForm settings export and import', () => {
  // Export and import read the form by field name, so a JOB_FIELDS entry with
  // no input would be saved as "" and never restored.
  test('every job field has an input in the form', () => {
    const { all } = renderForm();
    // The end comes from the Ends picker, with these fields.
    const missing = [...JOB_FIELD_NAMES, 'endKind', 'endDate'].filter((field) => all(field).length === 0);
    expect(missing).toEqual([]);
  });

  // Import already ignores unknown job keys; this keeps settings files saved
  // before the raise field was removed importing if that ever changes.
  test('a settings file with the removed raise field still imports', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    settings.jobs[0] = { ...settings.jobs[0], postTaxAnnualIncome: '42000', yearlyRaisePercentage: '3' };

    importSettings(form, settings);
    await waitFor(() => expect(all('postTaxAnnualIncome')[0].value).toBe('42000'));
    expect(screen.queryByText(/Unable to import settings/)).toBeNull();
  });

  test('a settings file of a version this app does not know is refused and changes nothing', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '55555' } });

    importSettings(form, { ...settings, version: 3, jobs: [{ ...settings.jobs[0], postTaxAnnualIncome: '42000' }] });
    await screen.findByText(/Unable to import settings/);
    expect(all('postTaxAnnualIncome')[0].value).toBe('55555');
  });


  test('a settings file with an item of the wrong shape is refused, says what is wrong, and changes nothing', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    fireEvent.change(all('postTaxAnnualIncome')[0], { target: { value: '55555' } });

    // A milestone that is null used to blank the page.
    importSettings(form, { ...settings, milestones: [null], jobs: [{ ...settings.jobs[0], postTaxAnnualIncome: '42000' }] });
    await screen.findByText('Unable to import settings from scenario.json: Milestone 1: should be an object.');
    expect(all('postTaxAnnualIncome')[0].value).toBe('55555');

    importSettings(form, { ...settings, jobs: [{ ...settings.jobs[0], end: { kind: 'date', date: 2030 } }] });
    await screen.findByText('Unable to import settings from scenario.json: Income 1: "end.date" should be text.');
    expect(all('postTaxAnnualIncome')[0].value).toBe('55555');
  });

  test('a backup leaves out scenarios that are not valid, including settings of the wrong shape, and says how many', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    const scenario = (id: string, scenarioSettings: object) => ({
      id, name: id, savedAt: '2026-12-01T00:00:00.000Z', tags: { dimensions: {}, labels: [] }, settings: scenarioSettings,
    });

    importSettings(form, {
      pretireScenariosBackup: 1,
      scenarios: [
        scenario('Good', settings),
        scenario('Null income', { ...settings, jobs: [null] }),
        scenario('Numbers', { ...settings, startingBalance: 1000000 }),
        { ...scenario('No name', settings), name: undefined },
      ],
    });
    await screen.findByText(/From scenario\.json: added 1 scenario; left out 3 scenarios that aren't valid\./);
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) as string);
    expect(stored.scenarios.map((saved: { name: string }) => saved.name)).toEqual(['Good']);
  });

  test('scenarios already saved in this browser load as before, even ones the import check would refuse', () => {
    // Settings saved before the check, with a number where text belongs.
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      scenarios: [{ id: 'old', name: 'Old', savedAt: '2026-01-01T00:00:00.000Z', settings: {
        version: 2, startingBalance: 500000, monthlyExpenses: '-3000', endYear: '2090',
        retirement: { mode: 'ready', confidence: '90', date: '', noLaterThan: '' },
        milestones: [], jobs: [], life_events: [],
        inflation: { averageAnnualReturnPercentage: '2.9', standardDeviationPercentage: '1.1' }, asset_classes: [],
      } }],
    }));
    renderForm();
    expect(within(screen.getByLabelText('Saved scenarios')).getByRole('option', { name: 'Old' })).toBeInTheDocument();
  });

  test('a backup keeps out scenarios of a version this app does not know, or without retirement', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    const scenario = (id: string, scenarioSettings: object) => ({
      id, name: id, savedAt: '2026-12-01T00:00:00.000Z', tags: { dimensions: {}, labels: [] }, settings: scenarioSettings,
    });

    importSettings(form, {
      pretireScenariosBackup: 1,
      scenarios: [
        scenario('Current', settings),
        scenario('Newer app', { ...settings, version: 3 }),
        // Version 2 is read as it is, so it must have retirement.
        scenario('No retirement', { ...settings, retirement: undefined }),
      ],
    });
    await waitFor(() => expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull());
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) as string);
    expect(stored.scenarios.map((saved: { name: string }) => saved.name)).toEqual(['Current']);
  });

  test('inflation switches export as true/false and import back to their own jobs', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    await waitFor(() => expect(all('adjustForInflation')).toHaveLength(2));
    fireEvent.click(all('adjustForInflation')[0]);

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.jobs.map((job: any) => job.adjustForInflation)).toEqual([false, true]);

    // Flip both switches, then import: each should go back to its saved state.
    fireEvent.click(all('adjustForInflation')[0]);
    fireEvent.click(all('adjustForInflation')[1]);
    importSettings(form, settings);
    await waitFor(() =>
      expect(all('adjustForInflation').map((input) => input.checked)).toEqual([false, true])
    );
  });

  test('an inflation switch saved as the text "false" imports as off', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    await waitFor(() => expect(all('adjustForInflation')).toHaveLength(2));
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();

    importSettings(form, {
      ...settings,
      jobs: [{ ...settings.jobs[0], adjustForInflation: 'false' }, { ...settings.jobs[1], adjustForInflation: 'on' }],
    });
    await waitFor(() =>
      expect(all('adjustForInflation').map((input) => input.checked)).toEqual([false, true])
    );
  });

  test('when each income ends survives exporting and importing', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    fireEvent.click(screen.getByText('Add job'));
    await waitFor(() => expect(ends()).toHaveLength(3));
    fireEvent.click(screen.getAllByLabelText('Or on a date if sooner')[0]);
    fireEvent.change(screen.getAllByLabelText('Ends: earlier date')[0], { target: { value: '2040-06-01' } });
    fireEvent.change(ends()[1], { target: { value: 'date' } });
    fireEvent.change(screen.getByLabelText('Ends: date'), { target: { value: '2035-01-01' } });
    fireEvent.change(ends()[2], { target: { value: 'never' } });

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.version).toBe(2);
    expect(settings.jobs.map((job: any) => job.end)).toEqual([
      { kind: 'retirement', date: '2040-06-01' },
      { kind: 'date', date: '2035-01-01' },
      { kind: 'never' },
    ]);

    ends().forEach((select) => fireEvent.change(select, { target: { value: 'retirement' } }));
    importSettings(form, settings);
    await waitFor(() => expect(ends().map((select) => select.value)).toEqual(['retirement', 'date', 'never']));
    expect(new FormData(form).getAll('jobs[][endsSooner]')).toEqual(['0']);
    expect(all('endDate').map((input) => input.value)).toEqual(['2040-06-01', '2035-01-01', '']);
  });

  test('a settings file from before income had a type keeps running income on its own dates', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    delete settings.version;
    delete settings.retirement;
    const { end, ...oldJob } = settings.jobs[0];
    settings.jobs = [
      { ...oldJob, postTaxAnnualIncome: '90000', endDate: '2042-07-01' },
      { ...oldJob, postTaxAnnualIncome: '26000', startDate: '2058-01-01', endDate: '' }, // Social Security
    ];
    settings.life_events = [];

    importSettings(form, settings);
    await waitFor(() => expect(ends()).toHaveLength(2));
    // The job retires on its old end date; Social Security keeps paying.
    expect(ends().map((select) => select.value)).toEqual(['retirement', 'never']);
    expect(screen.getByLabelText('On a date:')).toBeChecked();
    expect(screen.getByLabelText('Retirement date')).toHaveValue('2042-07-01');
  });

  test('importing more jobs than rows adds rows and fills every field', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    settings.jobs = [
      { ...settings.jobs[0], postTaxAnnualIncome: '60000', end: { kind: 'retirement', date: '2040-07-01' } },
      { ...settings.jobs[0], postTaxAnnualIncome: '20000', end: { kind: 'never' } },
    ];

    importSettings(form, settings);
    await waitFor(() => expect(all('postTaxAnnualIncome')).toHaveLength(2));
    expect(all('postTaxAnnualIncome').map((input) => input.value)).toEqual(['60000', '20000']);
    expect(all('endDate')[0].value).toBe('2040-07-01');
    expect(ends().map((select) => select.value)).toEqual(['retirement', 'never']);
  });

});

describe('MonteCarloForm retirement settings', () => {
  test('new plans retire when ready, at 90% confidence', () => {
    const { form } = renderForm();
    const data = new FormData(form);

    expect(data.get('retirement[mode]')).toBe('ready');
    expect(data.get('retirement[confidence]')).toBe('90');
    expect(screen.getByLabelText('Retirement date')).toBeDisabled();
  });

  test('choosing a date enables the date field and submits it', () => {
    const { form } = renderForm();
    fireEvent.click(screen.getByLabelText('On a date:'));
    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: '2041-03-01' } });

    const data = new FormData(form);
    expect(data.get('retirement[mode]')).toBe('date');
    expect(data.get('retirement[date]')).toBe('2041-03-01');
  });

  test('the retirement setting survives exporting and importing', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByLabelText('On a date:'));
    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: '2041-03-01' } });
    fireEvent.change(screen.getByLabelText('Desired success rate'), { target: { value: '80' } });

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.retirement).toEqual({ mode: 'date', confidence: '80', date: '2041-03-01', noLaterThan: '' });

    fireEvent.click(screen.getByLabelText("When I'm ready"));
    fireEvent.change(screen.getByLabelText('Desired success rate'), { target: { value: '95' } });
    importSettings(form, settings);
    await waitFor(() => expect(screen.getByLabelText('On a date:')).toBeChecked());
    expect(screen.getByLabelText('Desired success rate')).toHaveValue(80);
    expect(screen.getByLabelText('Retirement date')).toHaveValue('2041-03-01');
  });

  test('"Already retired" survives exporting and importing', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByLabelText('Already retired'));

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.retirement.mode).toBe('retired');

    fireEvent.click(screen.getByLabelText("When I'm ready"));
    importSettings(form, settings);
    await waitFor(() => expect(screen.getByLabelText('Already retired')).toBeChecked());
    expect(new FormData(form).get('retirement[mode]')).toBe('retired');
  });

  test('an older file retires on its last work income end date, which is then cleared', async () => {
    const readExport = captureExport();
    const { form, all } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    delete settings.version;
    delete settings.retirement;
    const { end, ...oldJob } = settings.jobs[0];
    settings.jobs = [
      { ...oldJob, postTaxAnnualIncome: '60000', endDate: '2031-07-01' }, // job change
      { ...oldJob, postTaxAnnualIncome: '80000', startDate: '2031-07-01', endDate: '2044-07-01' },
      { ...oldJob, postTaxAnnualIncome: '20000', endDate: '2044-07-01', atRetirement: 'unaffected' },
    ];
    settings.life_events = [];

    importSettings(form, settings);
    await waitFor(() => expect(all('postTaxAnnualIncome')).toHaveLength(3));
    expect(screen.getByLabelText('On a date:')).toBeChecked();
    expect(screen.getByLabelText('Retirement date')).toHaveValue('2044-07-01');
    expect(ends().map((select) => select.value)).toEqual(['retirement', 'retirement', 'date']);
    expect(all('endDate').map((input) => input.value)).toEqual(['2031-07-01', '', '2044-07-01']);
  });

  test('an older file with open-ended work income retires when ready', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByLabelText('On a date:'));
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    delete settings.version;
    delete settings.retirement;
    const { end, ...oldJob } = settings.jobs[0];
    settings.jobs = [{ ...oldJob, postTaxAnnualIncome: '60000', endDate: '', atRetirement: 'stops' }];
    settings.life_events = [];

    importSettings(form, settings);
    await waitFor(() => expect(screen.getByLabelText("When I'm ready")).toBeChecked());
  });

  test('life events dated Retirement submit with their own row and survive export and import', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Add a life event'));
    const pickers = () => screen.getAllByLabelText('Date') as HTMLSelectElement[];
    await waitFor(() => expect(pickers()).toHaveLength(2));
    // New life events are on a date.
    expect(pickers().map((select) => select.value)).toEqual(['date', 'date']);
    fireEvent.change(pickers()[1], { target: { value: 'retirement' } });

    expect(new FormData(form).getAll('life_events[][onKind]')).toEqual(['date', 'retirement']);
    // Every row still submits a date.
    expect(new FormData(form).getAll('life_events[][date]')).toHaveLength(2);
    expect(screen.getByText('Happens when you retire')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.life_events.map((event: any) => event.on)).toEqual([
      { kind: 'date', date: '' },
      { kind: 'retirement' },
    ]);

    fireEvent.change(pickers()[1], { target: { value: 'date' } });
    importSettings(form, settings);
    await waitFor(() => expect(pickers().map((select) => select.value)).toEqual(['date', 'retirement']));
  });

  test('"Already retired" submits its mode, with no retirement date', () => {
    const { form } = renderForm();
    fireEvent.click(screen.getByLabelText('Already retired'));

    const data = new FormData(form);
    expect(data.get('retirement[mode]')).toBe('retired');
    expect(data.has('retirement[date]')).toBe(false);
    expect(screen.getByRole('button', { name: 'Run Simulation' })).toBeEnabled();
  });

  test('a date before the plan starts suggests "Already retired"', () => {
    renderForm();
    fireEvent.click(screen.getByLabelText('On a date:'));
    const lastYear = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: `${lastYear}-12-31` } });
    expect(screen.getByText(/Did you mean "Already retired"\?/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: `${lastYear + 1}-01-01` } });
    expect(screen.queryByText(/Did you mean "Already retired"\?/)).toBeNull();
  });

  test('"No later than" is submitted only when checked and retiring when ready, and survives export and import', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    const box = () => screen.getByLabelText('No later than') as HTMLInputElement;
    const date = () => screen.getByLabelText('No later than date') as HTMLInputElement;
    expect(date()).toBeDisabled();

    fireEvent.click(box());
    fireEvent.change(date(), { target: { value: '2045-03-01' } });
    expect(new FormData(form).get('retirement[noLaterThan]')).toBe('2045-03-01');

    // Only for "When I'm ready".
    fireEvent.click(screen.getByLabelText('On a date:'));
    expect(box()).toBeDisabled();
    expect(new FormData(form).has('retirement[noLaterThan]')).toBe(false);
    fireEvent.click(screen.getByLabelText("When I'm ready"));

    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    expect(settings.retirement.noLaterThan).toBe('2045-03-01');

    fireEvent.click(box());
    expect(new FormData(form).has('retirement[noLaterThan]')).toBe(false);
    importSettings(form, settings);
    await waitFor(() => expect(box()).toBeChecked());
    expect(date()).toHaveValue('2045-03-01');
    expect(new FormData(form).get('retirement[noLaterThan]')).toBe('2045-03-01');
  });

});

describe('MonteCarloForm fixed-date plans', () => {
  test("can't run without a retirement date", () => {
    renderForm();
    const run = screen.getByRole('button', { name: 'Run Simulation' });
    expect(run).toBeEnabled();

    fireEvent.click(screen.getByLabelText('On a date:'));
    expect(run).toBeDisabled();
    expect(screen.getByText(/Pick a retirement date, or choose/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: '2041-03-01' } });
    expect(run).toBeEnabled();
  });

  test('an imported fixed-date plan with its date can run', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.click(screen.getByText('Export settings'));
    const settings = await readExport();
    settings.retirement = { mode: 'date', confidence: '90', date: '2041-03-01' };

    importSettings(form, settings);
    await waitFor(() => expect(screen.getByLabelText('On a date:')).toBeChecked());
    expect(screen.getByRole('button', { name: 'Run Simulation' })).toBeEnabled();
  });
});

describe('MonteCarloForm desired success rate field', () => {
  test('submits the last valid rate while a new one is being typed, and shows it again on leaving', () => {
    const { form } = renderForm();
    const field = screen.getByLabelText('Desired success rate');

    fireEvent.change(field, { target: { value: '8' } }); // on the way to 85
    expect(new FormData(form).get('retirement[confidence]')).toBe('90');
    fireEvent.change(field, { target: { value: '85' } });
    expect(new FormData(form).get('retirement[confidence]')).toBe('85');

    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(field).toHaveValue(85);
  });
});

describe('MonteCarloForm saved scenarios', () => {
  const field = (form: HTMLFormElement, name: string) =>
    form.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const scenarioSelect = () => screen.getByLabelText('Saved scenarios') as HTMLSelectElement;
  const optionNames = () => Array.from(scenarioSelect().options).slice(1).map((option) => option.text);

  // Save as new opens a dialog with a name and tags.
  const saveAs = (name: string, tags: string[] = []) => {
    fireEvent.click(screen.getByText('Save as new…'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    tags.forEach((tag) => addTagText(tag));
    fireEvent.click(screen.getByRole('button', { name: 'Save scenario' }));
  };
  const tagInput = () => screen.getByLabelText('Tags');
  // Typing a whole tag and pressing Enter adds it (the top suggestion is that tag).
  const addTagText = (text: string) => {
    fireEvent.change(tagInput(), { target: { value: text } });
    fireEvent.keyDown(tagInput(), { key: 'Enter' });
  };


  test('saves the form under a name, in this browser only', () => {
    const { form } = renderForm();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '750000' } });
    saveAs('Married in Austin');

    expect(optionNames()).toEqual(['Married in Austin']);
    expect(scenarioSelect().selectedOptions[0].text).toBe('Married in Austin');
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    expect(stored.scenarios[0].settings.startingBalance).toBe('750000');
  });

  test('Enter in the name field saves the scenario instead of running the simulation', () => {
    renderForm();
    fireEvent.click(screen.getByText('Save as new…'));
    const nameInput = screen.getByLabelText('Name');
    fireEvent.change(nameInput, { target: { value: 'Single' } });

    // Enter's default in a form field is submitting the form; false means
    // that was prevented.
    expect(fireEvent.keyDown(nameInput, { key: 'Enter' })).toBe(false);
    expect(optionNames()).toEqual(['Single']);
  });

  test('picking a scenario fills the form and runs it', async () => {
    const { form, submit } = renderForm();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '500000' } });
    saveAs('Lean');
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '900000' } });
    saveAs('Comfortable');

    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });

    expect(field(form, 'startingBalance').value).toBe('500000');
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith(form);
  });

  test("a picked scenario runs with its own retirement setting and success rate", async () => {
    const { form, submit } = renderForm();
    fireEvent.click(screen.getByLabelText('On a date:'));
    fireEvent.change(screen.getByLabelText('Retirement date'), { target: { value: '2041-03-01' } });
    fireEvent.change(screen.getByLabelText('Desired success rate'), { target: { value: '80' } });
    saveAs('Fixed date');
    fireEvent.click(screen.getByLabelText("When I'm ready"));
    fireEvent.change(screen.getByLabelText('Desired success rate'), { target: { value: '95' } });

    let submitted: FormData | undefined;
    submit.mockImplementation(() => {
      submitted = new FormData(form);
    });
    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submitted!.get('retirement[mode]')).toBe('date');
    expect(submitted!.get('retirement[date]')).toBe('2041-03-01');
    expect(submitted!.get('retirement[confidence]')).toBe('80');
  });

  test('a scenario with more income sources runs only once its rows are filled', async () => {
    const view = renderForm();
    fireEvent.click(screen.getByText('Add job'));
    await waitFor(() => expect(view.all('postTaxAnnualIncome')).toHaveLength(2));
    fireEvent.change(view.all('postTaxAnnualIncome')[1], { target: { value: '25000' } });
    saveAs('Two jobs');
    view.unmount();

    // A fresh page has one income row.
    const { all, submit } = renderForm();
    expect(all('postTaxAnnualIncome')).toHaveLength(1);

    let incomesWhenRun: string[] = [];
    submit.mockImplementation(() => {
      incomesWhenRun = all('postTaxAnnualIncome').map((input) => input.value);
    });
    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(incomesWhenRun).toHaveLength(2);
    expect(incomesWhenRun[1]).toBe('25000');
  });

  test("shows what the scenario bar did right under it", () => {
    renderForm();
    saveAs('Near the bar');
    expect(screen.getByRole('status')).toHaveTextContent('Saved "Near the bar".');
  });

  test('the export file name follows a rename, so deleting afterwards still resets it', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    renderForm();
    saveAs('Old name');
    const exportName = screen.getByPlaceholderText('pretire-montecarlo-settings') as HTMLInputElement;
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByPlaceholderText('Scenario name'), { target: { value: 'New name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(exportName.value).toBe('New name');
    fireEvent.click(screen.getByText('Delete'));
    expect(exportName.value).toBe('pretire-montecarlo-settings');
  });

  test("deleting a scenario stops using its name for the export file", () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    renderForm();
    saveAs('Old plan');
    const exportName = screen.getByPlaceholderText('pretire-montecarlo-settings') as HTMLInputElement;
    expect(exportName.value).toBe('Old plan');
    fireEvent.click(screen.getByText('Delete'));
    expect(exportName.value).toBe('pretire-montecarlo-settings');
  });

  test('saves over, renames, and deletes the picked scenario', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const { form } = renderForm();
    saveAs('Plan');
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    let stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    expect(stored.scenarios).toHaveLength(1);
    expect(stored.scenarios[0].settings.startingBalance).toBe('123');

    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByPlaceholderText('Scenario name'), { target: { value: 'Plan B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(optionNames()).toEqual(['Plan B']);

    fireEvent.click(screen.getByText('Delete'));
    expect(optionNames()).toEqual([]);
    stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    expect(stored.scenarios).toEqual([]);
    // The form keeps the deleted scenario's settings.
    expect(field(form, 'startingBalance').value).toBe('123');
  });

  // Settings as another tab would have saved them.
  const otherTabScenario = (id: string, name: string) => ({
    id,
    name,
    savedAt: '2026-10-01T00:00:00.000Z',
    settings: {
      startingBalance: '1', monthlyExpenses: '0', endYear: '2100', jobs: [], life_events: [],
      inflation: { averageAnnualReturnPercentage: '2', standardDeviationPercentage: '1' }, asset_classes: [],
    },
  });
  const storedNames = () =>
    JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios.map((scenario: any) => scenario.name);

  test("saving here keeps what another tab saved since this tab opened", async () => {
    const readExport = captureExport();
    renderForm();
    // Another tab saves while this one still shows an empty list.
    window.localStorage.setItem(
      'pretire.savedScenarios.v1',
      JSON.stringify({ scenarios: [otherTabScenario('other', 'From the other tab')] })
    );

    saveAs('From this tab');
    expect(storedNames()).toEqual(['From the other tab', 'From this tab']);

    fireEvent.click(screen.getByText('Export all scenarios'));
    const backup = await readExport();
    expect(backup.scenarios.map((scenario: any) => scenario.name)).toEqual(['From the other tab', 'From this tab']);
    expect(storedNames()).toEqual(['From the other tab', 'From this tab']);
  });

  test('shows what another tab saves, and unpicks a scenario it deletes', () => {
    renderForm();
    saveAs('Mine');
    const mine = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios[0];
    const otherTabWrites = (scenarios: unknown[]) => {
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios }));
      fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
    };

    otherTabWrites([mine, otherTabScenario('other', 'From the other tab')]);
    expect(optionNames()).toEqual(['Mine', 'From the other tab']);
    expect(scenarioSelect().selectedOptions[0].text).toBe('Mine');

    otherTabWrites([otherTabScenario('other', 'From the other tab')]);
    expect(optionNames()).toEqual(['From the other tab']);
    expect(scenarioSelect().value).toBe('');
  });

  test('unpicks the scenario when another tab saves other settings for it, and keeps the form', () => {
    const { form } = renderForm();
    saveAs('Mine');
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '777' } });
    const otherTabWrites = (change: (scenario: any) => any) => {
      const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
      window.localStorage.setItem(
        'pretire.savedScenarios.v1',
        JSON.stringify({ ...stored, scenarios: stored.scenarios.map(change) })
      );
      fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
    };

    // New tags or a new name from another tab keep it picked.
    otherTabWrites((scenario) => ({
      ...scenario,
      name: 'Mine too',
      tags: { dimensions: { Household: 'Married' }, labels: [] },
      tagsSavedAt: '2099-01-01T00:00:00.000Z',
    }));
    expect(scenarioSelect().selectedOptions[0].text).toBe('Mine too');

    // New settings from another tab (a Save there, or a restore) unpick it.
    otherTabWrites((scenario) => ({
      ...scenario,
      savedAt: '2099-01-01T00:00:00.000Z',
      settings: { ...scenario.settings, startingBalance: '5' },
    }));
    expect(scenarioSelect().value).toBe('');
    expect(screen.getByText(/"Mine too" was saved with other settings in another tab/)).toBeInTheDocument();
    expect(field(form, 'startingBalance').value).toBe('777');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    // Picking it again loads the new settings and keeps it picked.
    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });
    expect(field(form, 'startingBalance').value).toBe('5');
    expect(scenarioSelect().selectedOptions[0].text).toBe('Mine too');
  });

  test('keeps the scenario picked when another tab saves it with the same settings', () => {
    const { form } = renderForm();
    saveAs('Mine');
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    stored.scenarios[0].savedAt = '2099-01-01T00:00:00.000Z';
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify(stored));
    fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
    expect(scenarioSelect().selectedOptions[0].text).toBe('Mine');
    expect(screen.queryByText(/was saved with other settings in another tab/)).toBeNull();

    // A Save here then works as usual.
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const [saved] = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    expect(saved.settings.startingBalance).toBe('42');
    expect(screen.getByRole('status')).toHaveTextContent('Saved "Mine".');
  });

  test("Save doesn't write over other settings another tab saved, even if this tab didn't hear of them", () => {
    const { form } = renderForm();
    saveAs('Mine');
    // Another tab saves other settings, and no storage event comes here.
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    stored.scenarios[0] = {
      ...stored.scenarios[0],
      savedAt: '2099-01-01T00:00:00.000Z',
      settings: { ...stored.scenarios[0].settings, startingBalance: '5' },
    };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify(stored));

    fireEvent.change(field(form, 'startingBalance'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const [kept] = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    expect(kept.settings.startingBalance).toBe('5');
    expect(scenarioSelect().value).toBe('');
    expect(screen.getByText(/"Mine" was saved with other settings in another tab/)).toBeInTheDocument();
    expect(field(form, 'startingBalance').value).toBe('42');
  });

  test('a change another tab saved counts even if the form would not show it', () => {
    renderForm();
    saveAs('Mine');
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    expect(stored.scenarios[0].settings.retirement.mode).toBe('ready');
    // A retirement date is kept, but hidden while the plan retires when ready.
    stored.scenarios[0] = {
      ...stored.scenarios[0],
      savedAt: '2099-01-01T00:00:00.000Z',
      settings: { ...stored.scenarios[0].settings, retirement: { ...stored.scenarios[0].settings.retirement, date: '2040-01-01' } },
    };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify(stored));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const [kept] = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    expect(kept.settings.retirement.date).toBe('2040-01-01');
    expect(scenarioSelect().value).toBe('');
  });

  test("Save keeps a rename or tags another tab gave the scenario", () => {
    const { form } = renderForm();
    saveAs('Mine');
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    stored.scenarios[0] = {
      ...stored.scenarios[0],
      name: 'Renamed elsewhere',
      tags: { dimensions: { Household: 'Married' }, labels: [] },
    };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify(stored));

    fireEvent.change(field(form, 'startingBalance'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const [saved] = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    expect(saved).toMatchObject({ name: 'Renamed elsewhere', tags: { dimensions: { Household: 'Married' } } });
    expect(saved.settings.startingBalance).toBe('42');
  });

  test('Save puts back a picked scenario that another tab deleted', () => {
    renderForm();
    saveAs('Keep me');
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [] }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(storedNames()).toEqual(['Keep me']);
  });

  test('picking another scenario closes the name field instead of renaming it', () => {
    renderForm();
    saveAs('First');
    saveAs('Second');
    fireEvent.click(screen.getByText('Rename'));
    expect(screen.getByPlaceholderText('Scenario name')).toHaveValue('Second');

    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });
    expect(screen.queryByPlaceholderText('Scenario name')).toBeNull();
    expect(optionNames()).toEqual(['First', 'Second']);
  });

  test('a save the browser refuses shows an error and leaves the list as it was', () => {
    renderForm();
    saveAs('Kept');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    saveAs('Refused');
    // The dialog stays open, with the name, and says why, since it covers the bar.
    expect(screen.getByRole('dialog')).toHaveTextContent(/Couldn't save: this browser is blocking or out of storage/);
    expect(screen.getByLabelText('Name')).toHaveValue('Refused');
    expect(optionNames()).toEqual(['Kept']);
  });

  test('export all says so when it could not record the backup date', async () => {
    const readExport = captureExport();
    renderForm();
    saveAs('Plan');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    fireEvent.click(screen.getByText('Export all scenarios'));
    await readExport();
    expect(screen.getByText(/Exported 1 saved scenario\(s\) as .*Couldn't record the backup date/)).toBeInTheDocument();
    expect(screen.queryByText(/Import it to restore them/)).toBeNull();
    expect(screen.getByText(/Last backed up: never/)).toBeInTheDocument();
  });

  test('declining the delete confirmation keeps the scenario', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderForm();
    saveAs('Stay');
    fireEvent.click(screen.getByText('Delete'));
    expect(optionNames()).toEqual(['Stay']);
    expect(scenarioSelect().selectedOptions[0].text).toBe('Stay');
  });

  test('saved scenarios are there after a reload, with none picked', () => {
    renderForm();
    saveAs('Keeper');
    cleanup();

    renderForm();
    expect(optionNames()).toEqual(['Keeper']);
    expect(scenarioSelect().value).toBe('');
  });

  test('export all writes a backup that import restores', async () => {
    const readExport = captureExport();
    renderForm();
    saveAs('One');
    saveAs('Two');
    fireEvent.click(screen.getByText('Export all scenarios'));
    const backup = await readExport();
    expect(backup.scenarios.map((scenario: any) => scenario.name)).toEqual(['One', 'Two']);
    expect(screen.getByText(/Last backed up: (?!never)/)).toBeInTheDocument();

    // The browser clears the site's data; the next visit starts empty.
    cleanup();
    window.localStorage.clear();
    const { form } = renderForm();
    expect(optionNames()).toEqual([]);
    importSettings(form, backup);
    expect(await screen.findByText(/added 2 scenarios/)).toBeInTheDocument();
    expect(optionNames()).toEqual(['One', 'Two']);
    const stored = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!);
    expect(stored.scenarios.map((scenario: any) => scenario.name)).toEqual(['One', 'Two']);
  });

  test('restoring a backup says what it did, and never doubles up names', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    saveAs('Lean');
    fireEvent.click(screen.getByText('Export all scenarios'));
    const backup = await readExport();

    importSettings(form, backup);
    expect(await screen.findByText(/Everything in scenario\.json is already saved here/)).toBeInTheDocument();

    // A different scenario with the same name, as if from another browser.
    importSettings(form, {
      ...backup,
      scenarios: [{ ...backup.scenarios[0], id: 'from-elsewhere' }],
    });
    expect(await screen.findByText(/added 1 scenario; added "\(restored\)" to one name/)).toBeInTheDocument();
    expect(optionNames()).toEqual(['Lean', 'Lean (restored)']);
  });

  test('restoring a newer copy of the picked scenario unpicks it, so Save cannot overwrite it', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '500000' } });
    saveAs('Plan');
    fireEvent.click(screen.getByText('Export all scenarios'));
    const backup = await readExport();
    // The backup's copy is newer, as if saved later in another browser.
    backup.scenarios[0] = {
      ...backup.scenarios[0],
      savedAt: '2099-01-01T00:00:00.000Z',
      settings: { ...backup.scenarios[0].settings, startingBalance: '777' },
    };

    importSettings(form, backup);
    expect(await screen.findByText(/newer copy of "Plan", so it's no longer picked/)).toBeInTheDocument();
    expect(scenarioSelect().value).toBe('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(field(form, 'startingBalance').value).toBe('500000');

    fireEvent.change(scenarioSelect(), { target: { value: scenarioSelect().options[1].value } });
    expect(field(form, 'startingBalance').value).toBe('777');
  });

  test('a restore the browser refuses shows an error and changes nothing', async () => {
    const readExport = captureExport();
    const { form } = renderForm();
    saveAs('Plan');
    fireEvent.click(screen.getByText('Export all scenarios'));
    const backup = await readExport();
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    importSettings(form, { ...backup, scenarios: [{ ...backup.scenarios[0], id: 'elsewhere', name: 'New' }] });
    expect(await screen.findByText(/Couldn't save: this browser is blocking or out of storage/)).toBeInTheDocument();
    expect(optionNames()).toEqual(['Plan']);
  });
});

describe('MonteCarloForm scenario tags', () => {
  const field = (form: HTMLFormElement, name: string) =>
    form.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const tagInput = () => screen.getByLabelText('Tags');
  const typeTag = (text: string) => fireEvent.change(tagInput(), { target: { value: text } });
  const pressEnter = () => fireEvent.keyDown(tagInput(), { key: 'Enter' });
  const openSaveAs = (name?: string) => {
    fireEvent.click(screen.getByText('Save as new…'));
    if (name) fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
  };
  const clickSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save scenario' }));
  const stored = () => JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
  const suggestionTexts = () => screen.queryAllByRole('option').map((option) => option.textContent);

  test('saves a new scenario with dimension tags and labels', () => {
    renderForm();
    openSaveAs('Austin, married');
    typeTag('Household: Married');
    pressEnter();
    typeTag('favorite');
    pressEnter();
    clickSave();

    expect(stored()[0]).toMatchObject({
      name: 'Austin, married',
      tags: { dimensions: { Household: 'Married' }, labels: ['favorite'] },
    });
  });

  test('Enter in the tag field adds the tag without saving or running anything', () => {
    renderForm();
    openSaveAs('Plan');
    typeTag('Household: Single');
    expect(pressEnter()).toBe(false);
    expect(screen.getByLabelText('Remove tag Household: Single')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(window.localStorage.getItem('pretire.savedScenarios.v1')).toBeNull();
  });

  test('suggests dimensions and values already in use', () => {
    renderForm();
    openSaveAs('First');
    typeTag('Household: Married');
    pressEnter();
    clickSave();

    openSaveAs('Second');
    // The new dialog starts from First's tags; clear them to start fresh.
    fireEvent.click(screen.getByLabelText('Remove tag Household: Married'));
    typeTag('hou');
    expect(suggestionTexts()).toContain('Household: …');
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Household: …' }));
    expect(tagInput()).toHaveValue('Household: ');
    typeTag('Household: m');
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Household: Married' }));
    expect(screen.getByLabelText('Remove tag Household: Married')).toBeInTheDocument();
    expect(tagInput()).toHaveValue('');
  });

  test("starts from the picked scenario's tags, and saves a tag that was typed but not added", () => {
    renderForm();
    openSaveAs('Base');
    typeTag('Location: Austin');
    pressEnter();
    clickSave();

    openSaveAs('Variant');
    expect(screen.getByText('Tags copied from "Base".')).toBeInTheDocument();
    typeTag('Household: Married');
    clickSave();
    expect(stored()[1].tags).toEqual({ dimensions: { Location: 'Austin', Household: 'Married' }, labels: [] });
  });

  test("a tag gets the spelling another tab saved, even before this tab hears of it", () => {
    renderForm();
    openSaveAs('Mine');
    clickSave();
    const otherTab = { ...stored()[0], id: 'other', name: 'Other', tags: { dimensions: { Household: 'Married' }, labels: [] } };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [otherTab, stored()[0]] }));

    openSaveAs('New');
    typeTag('household: married');
    pressEnter();
    clickSave();
    expect(stored().find((s: any) => s.name === 'New').tags).toEqual({ dimensions: { Household: 'Married' }, labels: [] });
  });

  test("another tab's save while Save as is open keeps the dialog and what's typed", () => {
    renderForm();
    openSaveAs('Base');
    clickSave();
    openSaveAs('Half done');
    typeTag('Loc');
    const otherTab = { ...stored()[0], id: 'other', name: 'Other', tags: { dimensions: { Location: 'Austin' }, labels: [] } };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [stored()[0], otherTab] }));
    fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));

    expect(screen.getByLabelText('Name')).toHaveValue('Half done');
    expect(tagInput()).toHaveValue('Loc');
    // What the other tab saved is suggested right away.
    fireEvent.focus(tagInput());
    expect(screen.getAllByRole('option', { name: /Location: …/ })).toHaveLength(1);
  });

  test('Escape closes the suggestions first, then the dialog', async () => {
    renderForm();
    openSaveAs('Plan');
    typeTag('Household: Married');
    const suggestions = () => screen.queryAllByRole('option', { name: /Household: Married/ });
    expect(suggestions()).not.toHaveLength(0);
    fireEvent.keyDown(tagInput(), { key: 'Escape', keyCode: 27 });
    expect(suggestions()).toHaveLength(0);
    expect(screen.getByLabelText('Name')).toHaveValue('Plan');
    expect(tagInput()).toHaveValue('Household: Married');

    // The modal checks keyCode, so send it as a browser would.
    fireEvent.keyDown(tagInput(), { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('removes tags with their buttons or Backspace', () => {
    renderForm();
    openSaveAs('Plan');
    typeTag('Household: Single');
    pressEnter();
    typeTag('Location: Austin');
    pressEnter();
    typeTag('idea');
    pressEnter();

    fireEvent.click(screen.getByLabelText('Remove tag Household: Single'));
    fireEvent.keyDown(tagInput(), { key: 'Backspace' });
    clickSave();
    expect(stored()[0].tags).toEqual({ dimensions: { Location: 'Austin' }, labels: [] });
  });

  test('says when the tags match another scenario, and lists how their settings differ', () => {
    const { form } = renderForm();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '500000' } });
    openSaveAs('Austin, married');
    typeTag('Household: Married');
    pressEnter();
    clickSave();

    fireEvent.change(field(form, 'startingBalance'), { target: { value: '900000' } });
    openSaveAs('Austin, married, bigger');
    expect(screen.getByText('Same tags as "Austin, married".')).toBeInTheDocument();
    expect(screen.getByText('Starting balance: $900,000 vs $500,000')).toBeInTheDocument();

    typeTag('Housing: Buy');
    pressEnter();
    expect(screen.queryByText(/Same tags as/)).toBeNull();
  });

  test("edits a saved scenario's tags, shown under the dropdown", () => {
    renderForm();
    openSaveAs('Plan');
    typeTag('Household: Single');
    pressEnter();
    clickSave();
    expect(screen.getByLabelText('Tags of Plan')).toHaveTextContent('Household: Single');
    // An older save time: the edit gives the tags their own, later time
    // and leaves the settings' time as it was.
    const earlier = '2020-01-01T00:00:00.000Z';
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [{ ...stored()[0], savedAt: earlier }] }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    expect(screen.getByText('Edit tags for "Plan"')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).toBeNull();
    typeTag('Household: Married');
    pressEnter();
    typeTag('favorite');
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));

    expect(stored()[0].tags).toEqual({ dimensions: { Household: 'Married' }, labels: ['favorite'] });
    expect(stored()[0].savedAt).toBe(earlier);
    expect(stored()[0].tagsSavedAt > earlier).toBe(true);
    expect(screen.getByLabelText('Tags of Plan')).toHaveTextContent('Household: Married');
    expect(screen.getByRole('status')).toHaveTextContent('Saved the tags for "Plan".');
  });

  test('Save on a scenario from before tags had their own time keeps its tags at the old time', () => {
    renderForm();
    openSaveAs('Plan');
    clickSave();
    const earlier = '2020-01-01T00:00:00.000Z';
    const { tagsSavedAt: _none, ...old } = stored()[0];
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [{ ...old, savedAt: earlier }] }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(stored()[0].savedAt > earlier).toBe(true);
    expect(stored()[0].tagsSavedAt).toBe(earlier);
  });

  test('a restore that brings only newer tags keeps the picked scenario picked', async () => {
    const { form } = renderForm();
    openSaveAs('Plan');
    typeTag('Household: Single');
    pressEnter();
    clickSave();
    const plan = stored()[0];
    const later = new Date(Date.parse(plan.savedAt) + 60000).toISOString();

    importSettings(form, {
      pretireScenariosBackup: 1,
      scenarios: [{ ...plan, tags: { dimensions: { Household: 'Married' }, labels: [] }, tagsSavedAt: later }],
    });
    await screen.findByText(/From scenario\.json: updated 1 scenario with newer copies\.$/);
    expect(screen.queryByText(/no longer picked/)).toBeNull();
    expect((screen.getByLabelText('Saved scenarios') as HTMLSelectElement).value).toBe(plan.id);
    expect(screen.getByLabelText('Tags of Plan')).toHaveTextContent('Household: Married');
  });

  test('Edit tags closes, saying why, when another tab deletes the scenario', () => {
    renderForm();
    openSaveAs('Plan');
    clickSave();
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    typeTag('favorite');

    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [] }));
    fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(`"Plan" was deleted in another tab, so its tags weren't saved.`)).toHaveAttribute('role', 'alert');
    expect(stored()).toEqual([]);
  });

  test("Save tags says so when another tab deleted the scenario before this tab heard", () => {
    renderForm();
    openSaveAs('Plan');
    clickSave();
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    typeTag('favorite');
    // Deleted in storage, with no storage event yet.
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(`"Plan" was deleted in another tab, so its tags weren't saved.`)).toHaveAttribute('role', 'alert');
    expect(stored()).toEqual([]);
  });

  test('a tag edit the browser refuses keeps the dialog open and says why', () => {
    renderForm();
    openSaveAs('Plan');
    clickSave();
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    typeTag('favorite');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/Couldn't save: this browser is blocking or out of storage/);
    expect(stored()[0].tags).toBeUndefined();
  });

  test("an edited tag gets the spelling another tab saved, and doesn't change that tab's", () => {
    renderForm();
    openSaveAs('Mine');
    clickSave();
    // Another tab tagged a scenario after this one, with no storage event yet.
    const other = { ...stored()[0], id: 'other', name: 'Other', tags: { dimensions: { Household: 'Married' }, labels: [] } };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [stored()[0], other] }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    typeTag('household: married');
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(stored().map((s: any) => s.tags)).toEqual([
      { dimensions: { Household: 'Married' }, labels: [] },
      { dimensions: { Household: 'Married' }, labels: [] },
    ]);
  });

  test('editing tags compares with other scenarios, not the one being edited', () => {
    const { form } = renderForm();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '100' } });
    openSaveAs('One');
    typeTag('Household: Single');
    pressEnter();
    clickSave();
    fireEvent.change(field(form, 'startingBalance'), { target: { value: '200' } });
    openSaveAs('Two');
    typeTag('Household: Married');
    pressEnter();
    clickSave();

    // Two is picked. Its own tags don't count as a match...
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    expect(screen.queryByText(/Same tags as/)).toBeNull();
    // ...but changing them to One's does, comparing the two scenarios' own settings.
    typeTag('Household: Single');
    pressEnter();
    expect(screen.getByText('Same tags as "One".')).toBeInTheDocument();
    expect(screen.getByText('Starting balance: $200 vs $100')).toBeInTheDocument();
  });

  test('removing every tag leaves the scenario untagged', () => {
    renderForm();
    openSaveAs('Plan');
    typeTag('idea');
    pressEnter();
    clickSave();
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    fireEvent.click(screen.getByLabelText('Remove tag idea'));
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(stored()[0].tags).toBeUndefined();
    expect(screen.getByLabelText('Tags of Plan')).toHaveTextContent('No tags');
  });

  test('Cancel saves nothing, and a name is needed to save', () => {
    renderForm();
    openSaveAs();
    expect(screen.getByRole('button', { name: 'Save scenario' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(window.localStorage.getItem('pretire.savedScenarios.v1')).toBeNull();
  });
});

describe('MonteCarloForm scenario library', () => {
  const settings = {
    startingBalance: '1', monthlyExpenses: '0', endYear: '2100', jobs: [], life_events: [],
    inflation: { averageAnnualReturnPercentage: '2', standardDeviationPercentage: '1' }, asset_classes: [],
  };
  const seed = (scenarios: Array<[string, Record<string, string>, string[]?]>) =>
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
      scenarios: scenarios.map(([name, dimensions, labels = []], i) => ({
        id: `s${i}`, name, savedAt: '2026-10-01T00:00:00.000Z', settings: { ...settings, startingBalance: String(i) },
        ...(Object.keys(dimensions).length || labels.length ? { tags: { dimensions, labels } } : {}),
      })),
    }));
  const sample = () => seed([
    ['SB single', { Household: 'Single', Location: 'Santa Barbara' }, ['favorite']],
    ['Austin married', { Household: 'Married', Location: 'Austin' }],
    ['Austin single', { Household: 'Single', Location: 'Austin' }],
    ['Lisbon idea', { Location: 'Lisbon' }, ['idea']],
    ['Untagged', {}],
  ]);
  const library = () => screen.getByLabelText('Scenario library');
  const shownNames = () =>
    within(library()).queryAllByLabelText(/^Scenario /).map((row) => row.getAttribute('aria-label')!.replace('Scenario ', ''));
  const openLibrary = () => fireEvent.click(screen.getByRole('button', { name: /^Library/ }));
  // Each filter's menu holds its own checkboxes, so look for the value inside it.
  const toggleFilter = (dimension: string, value: string) => {
    const chip = within(library()).getByRole('button', { name: new RegExp(`^Filter by ${dimension}:`) });
    fireEvent.click(chip);
    fireEvent.click(within(chip.parentElement!).getByLabelText(value));
  };
  const groupHeadings = () =>
    within(library()).queryAllByText(/^(Household|Location): /, { selector: 'div' }).map((h) => h.textContent);

  test('opens and closes from the scenario bar, listing every scenario with its tags', () => {
    sample();
    renderForm();
    expect(screen.queryByLabelText('Scenario library')).toBeNull();
    openLibrary();
    expect(shownNames()).toEqual(['SB single', 'Austin married', 'Austin single', 'Lisbon idea', 'Untagged']);
    expect(within(library()).getByText('Showing 5 of 5 scenarios')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Scenario Untagged')).getByText('No tags')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Hide library/ }));
    expect(screen.queryByLabelText('Scenario library')).toBeNull();
  });

  test('filters: any value within a dimension, every dimension, "(none)", and labels', () => {
    sample();
    renderForm();
    openLibrary();
    toggleFilter('Location', 'Austin');
    toggleFilter('Location', 'Lisbon');
    expect(shownNames()).toEqual(['Austin married', 'Austin single', 'Lisbon idea']);
    toggleFilter('Household', 'Single');
    expect(shownNames()).toEqual(['Austin single']);

    fireEvent.click(within(library()).getAllByRole('button', { name: 'Clear filters' })[0]);
    toggleFilter('Household', '(none)');
    expect(shownNames()).toEqual(['Lisbon idea', 'Untagged']);
    toggleFilter('Tag', 'idea');
    expect(shownNames()).toEqual(['Lisbon idea']);
  });

  test('says when nothing matches, with a way back', () => {
    sample();
    renderForm();
    openLibrary();
    toggleFilter('Tag', 'favorite');
    toggleFilter('Location', 'Austin');
    expect(within(library()).getByText(/No scenarios match these filters/)).toBeInTheDocument();
    fireEvent.click(within(library()).getAllByRole('button', { name: 'Clear filters' })[0]);
    expect(shownNames()).toHaveLength(5);
  });

  test('checked labels match any of them', () => {
    sample();
    renderForm();
    openLibrary();
    toggleFilter('Tag', 'favorite');
    toggleFilter('Tag', 'idea');
    expect(shownNames()).toEqual(['SB single', 'Lisbon idea']);
  });

  test('a restored backup whose tags differ only in case filters and groups with the tags here', async () => {
    sample();
    const { form } = renderForm();
    openLibrary();
    importSettings(form, {
      pretireScenariosBackup: 1,
      scenarios: [{
        id: 'elsewhere', name: 'From elsewhere', savedAt: '2026-10-02T00:00:00.000Z', settings,
        tags: { dimensions: { location: 'AUSTIN', household: 'single' }, labels: [] },
      }],
    });
    expect(await screen.findByText(/added 1 scenario/)).toBeInTheDocument();

    expect(within(library()).queryAllByRole('button', { name: /^Filter by/ }).map((chip) => chip.textContent))
      .toEqual(['Household: Any', 'Location: Any', 'Tag: Any']);
    toggleFilter('Location', 'Austin');
    expect(shownNames()).toEqual(['Austin married', 'Austin single', 'From elsewhere']);
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'Household' } });
    expect(groupHeadings()).toEqual(['Household: Married 1', 'Household: Single 2']);
  });

  test('groups by one or two dimensions, in either order', () => {
    sample();
    renderForm();
    openLibrary();
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'Location' } });
    expect(groupHeadings()).toEqual(['Location: Austin 2', 'Location: Lisbon 1', 'Location: Santa Barbara 1', 'Location: (none) 1']);

    fireEvent.change(screen.getByLabelText('then'), { target: { value: 'Household' } });
    expect(groupHeadings()).toEqual([
      'Location: Austin 2', 'Household: Married 1', 'Household: Single 1',
      'Location: Lisbon 1', 'Household: (none) 1',
      'Location: Santa Barbara 1', 'Household: Single 1',
      'Location: (none) 1', 'Household: (none) 1',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Flip order' }));
    expect(screen.getByLabelText('Group by')).toHaveValue('Household');
    expect(groupHeadings().slice(0, 3)).toEqual(['Household: Married 1', 'Location: Austin 1', 'Household: Single 2']);
  });

  test('Load picks the scenario and runs it; Edit tags edits that row', () => {
    sample();
    const { submit, form } = renderForm();
    openLibrary();
    fireEvent.click(within(screen.getByLabelText('Scenario Austin single')).getByRole('button', { name: 'Load' }));
    expect(screen.getByLabelText('Saved scenarios')).toHaveDisplayValue('Austin single');
    expect((form.querySelector('[name="startingBalance"]') as HTMLInputElement).value).toBe('2');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(within(screen.getByLabelText('Scenario Austin single')).getByText('picked')).toBeInTheDocument();

    fireEvent.click(within(screen.getByLabelText('Scenario Lisbon idea')).getByRole('button', { name: 'Edit tags' }));
    expect(screen.getByText('Edit tags for "Lisbon idea"')).toBeInTheDocument();
  });

  test("shows each scenario's last results, marking ones from an older calculation", () => {
    const summary = (fingerprint: string) => ({ mode: 'ready', successRate: 0.894, medianReadyYear: 2040, confidence: 90, fingerprint });
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
      scenarios: [
        { id: 'a', name: 'Current', savedAt: '2026-10-01T00:00:00.000Z', settings, summary: summary(settingsFingerprint(settings)) },
        { id: 'b', name: 'Older', savedAt: '2026-10-01T00:00:00.000Z', settings, summary: summary(settingsFingerprint(settings).replace(/^\d+:/, '0:')) },
        { id: 'c', name: 'Never run', savedAt: '2026-10-01T00:00:00.000Z', settings },
      ],
    }));
    renderForm();
    openLibrary();
    expect(screen.getByLabelText('Results of Current')).toHaveTextContent(/^89% · ready 2040$/);
    expect(screen.getByLabelText('Results of Older')).toHaveTextContent(
      /^89% · ready 2040out of dateThe calculation changed since this ran\. Run it again\.$/
    );
    expect(screen.getByLabelText('Results of Never run')).toHaveTextContent(/^Not run$/);
  });

  test('a page left open over New Year marks this year\'s results as out of date', () => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(new Date('2026-12-31T23:30:00'));
    try {
      const summary = { mode: 'ready', successRate: 0.894, medianReadyYear: 2040, confidence: 90, fingerprint: settingsFingerprint(settings, 2027), startYear: 2027 };
      // Saved before summaries kept their year: the fingerprint has it.
      const { startYear: _year, ...withoutYear } = summary;
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
        scenarios: [
          { id: 'a', name: 'Eve', savedAt: '2026-12-31T00:00:00.000Z', settings, summary },
          { id: 'b', name: 'Older', savedAt: '2026-12-31T00:00:00.000Z', settings, summary: withoutYear },
        ],
      }));
      renderForm();
      openLibrary();
      expect(screen.getByLabelText('Results of Eve')).toHaveTextContent(/^89% · ready 2040$/);

      jest.setSystemTime(new Date('2027-01-01T00:30:00'));
      fireEvent.click(screen.getByRole('button', { name: /^Hide library/ }));
      openLibrary();
      // It says when it ran, and what to do.
      expect(screen.getByLabelText('Results of Eve')).toHaveTextContent(
        /^89% · ready 2040From 2026Update the starting balance, then run it again\.$/
      );
      expect(screen.getByLabelText('Results of Older')).toHaveTextContent(
        /^89% · ready 2040From 2026Update the starting balance, then run it again\.$/
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test("Compare shows a scenario's stored results, shaded", () => {
    const summary = { mode: 'ready', successRate: 0.962, medianReadyYear: 2038, confidence: 90, fingerprint: settingsFingerprint(settings), startYear: new Date().getFullYear() + 1 };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
      scenarios: [{ id: 'a', name: 'Plan', savedAt: '2026-10-01T00:00:00.000Z', settings, tags: { dimensions: { Household: 'Single' }, labels: [] }, summary }],
    }));
    renderForm();
    openLibrary();
    fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
    const planCell = within(library()).getByLabelText('Household Single');
    expect(planCell).toHaveTextContent(/^96% · 2038Plan/);
    expect(planCell).toHaveStyle({ background: '#0b4fc4' });
    expect(within(planCell).getByRole('button', { name: 'Load Plan' })).toBeInTheDocument();
  });

  test('switching to Compare after New Year shows the results as from last year', () => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(new Date('2026-12-31T23:30:00'));
    try {
      const summary = { mode: 'ready', successRate: 0.894, medianReadyYear: 2040, confidence: 90, fingerprint: settingsFingerprint(settings, 2027), startYear: 2027 };
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
        scenarios: [{ id: 'a', name: 'Eve', savedAt: '2026-12-31T00:00:00.000Z', settings, tags: { dimensions: { Household: 'Single' }, labels: [] }, summary }],
      }));
      renderForm();
      openLibrary();
      // Only the library renders again: the switch is its own.
      jest.setSystemTime(new Date('2027-01-01T00:30:00'));
      fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
      expect(within(library()).getByLabelText('Household Single')).toHaveTextContent('From 2026');
    } finally {
      jest.useRealTimers();
    }
  });

  test('Create in an empty cell copies a neighbor with the cell\'s tag, through Save as', async () => {
    sample();
    const { submit } = renderForm();
    openLibrary();
    fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
    fireEvent.click(within(library()).getByRole('button', { name: 'Create Household Married, Location Santa Barbara' }));
    fireEvent.click(within(library()).getByRole('button', { name: 'Start from SB single' }));

    // The neighbor loads and runs, and Save as opens with the changed tag.
    expect(screen.getByLabelText('Saved scenarios')).toHaveDisplayValue('SB single');
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('SB single (Married)');
    expect(dialog).toHaveTextContent('Copied from "SB single", with Household: Married.');
    expect(within(dialog).getByLabelText('Remove tag Household: Married')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Remove tag Location: Santa Barbara')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save scenario' }));

    const saved = JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    const created = saved.find((x: any) => x.name === 'SB single (Married)');
    expect(created.tags).toEqual({ dimensions: { Household: 'Married', Location: 'Santa Barbara' }, labels: ['favorite'] });
    expect(created.settings.startingBalance).toBe(saved.find((x: any) => x.name === 'SB single').settings.startingBalance);
    expect(within(library()).getByLabelText('Household Married, Location Santa Barbara')).toHaveTextContent('SB single (Married)');
  });

  test('Compare shows the scenarios in a grid, and Run there picks and runs one', async () => {
    sample();
    const { submit } = renderForm();
    openLibrary();
    fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
    expect(within(library()).queryByLabelText('Group by')).toBeNull();
    const grid = within(library()).getByRole('table', { name: 'Compare grid' });
    expect(within(grid).getByLabelText('Household Married, Location Austin')).toHaveTextContent('Not run');

    // The filters pin the grid.
    toggleFilter('Location', 'Austin');
    expect(within(grid).getAllByRole('columnheader').map((th) => th.textContent).slice(1)).toEqual(['Austin']);

    fireEvent.click(within(grid).getByRole('button', { name: 'Run Austin married' }));
    expect(screen.getByLabelText('Saved scenarios')).toHaveDisplayValue('Austin married');
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(within(library()).getByRole('button', { name: 'List' }));
    expect(within(library()).getByLabelText('Group by')).toBeInTheDocument();
  });

  describe('Manage tags', () => {
    const stored = () => JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
    const dialog = () => screen.getByRole('dialog');
    const openManage = () => {
      openLibrary();
      fireEvent.click(within(library()).getByRole('button', { name: 'Manage tags' }));
      expect(within(dialog()).getByText('Manage tags')).toBeInTheDocument();
    };
    const renameTo = (subject: string, text: string) => {
      fireEvent.click(within(dialog()).getByRole('button', { name: `Rename "${subject}"` }));
      fireEvent.change(within(dialog()).getByLabelText(`New name for "${subject}"`), { target: { value: text } });
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
    };
    const tagsOf = (name: string) => stored().find((s: any) => s.name === name).tags;

    test('lists each dimension, value and label with how many scenarios have it', () => {
      sample();
      renderForm();
      openManage();
      const dimensions = within(dialog()).getByLabelText('Dimensions');
      expect(within(dimensions).getAllByRole('listitem').map((item) => item.textContent?.replace(/RenameRemove$/, ''))).toEqual([
        'Household3 scenarios', 'Married1 scenario', 'Single2 scenarios',
        'Location4 scenarios', 'Austin2 scenarios', 'Lisbon1 scenario', 'Santa Barbara1 scenario',
      ]);
      const labels = within(dialog()).getByLabelText('Tags');
      expect(within(labels).getAllByRole('listitem').map((item) => item.textContent?.replace(/RenameRemove$/, '')))
        .toEqual(['favorite1 scenario', 'idea1 scenario']);
    });

    test('renames a value on each scenario that has it, as a tag edit', () => {
      sample();
      renderForm();
      openManage();
      renameTo('Location: Santa Barbara', '  SB ');
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Renamed "Location: Santa Barbara" to "Location: SB" on 1 scenario.');
      const sb = stored()[0];
      expect(sb.tags.dimensions).toEqual({ Household: 'Single', Location: 'SB' });
      expect(sb.savedAt).toBe('2026-10-01T00:00:00.000Z');
      expect(sb.tagsSavedAt > sb.savedAt).toBe(true);
      // The others aren't touched.
      expect(stored()[1].tagsSavedAt).toBeUndefined();
      expect(within(dialog()).getByRole('button', { name: 'Rename "Location: SB"' })).toBeInTheDocument();
      expect(screen.getByLabelText('Scenario SB single')).toHaveTextContent(/Location:\s*SB/);
    });

    test('a rename to a value already used asks, then merges with the spelling typed', () => {
      sample();
      renderForm();
      openManage();
      renameTo('Location: Lisbon', 'austin');
      expect(within(dialog()).getByText(
        '"Location: Austin" is already used by 2 scenarios. Rename "Location: Lisbon" (1 scenario) to it, so they are one value?'
      )).toBeInTheDocument();
      expect(tagsOf('Lisbon idea').dimensions.Location).toBe('Lisbon');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Merged "Location: Lisbon" into "Location: austin" on 1 scenario.');
      expect(['Lisbon idea', 'Austin married', 'Austin single'].map((name) => tagsOf(name).dimensions.Location))
        .toEqual(['austin', 'austin', 'austin']);
    });

    test('merges two dimensions, but not when a scenario has a value for both', () => {
      seed([
        ['A', { Loc: 'SB' }],
        ['B', { Location: 'Austin' }],
        ['C', { Loc: 'Goleta', Location: 'Goleta' }],
      ]);
      renderForm();
      openManage();
      renameTo('Loc', 'Location');
      expect(within(dialog()).getByRole('alert')).toHaveTextContent(
          'Can\'t merge "Loc" into "Location": this scenario has a value for both: "C". Remove one of the values from it first.'
      );
      expect(tagsOf('A').dimensions).toEqual({ Loc: 'SB' });

      // With C's "Loc" removed, the merge goes ahead after a question.
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "Loc: Goleta"' }));
      expect(within(dialog()).getByText('Remove "Loc: Goleta" from 1 scenario?')).toBeInTheDocument();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      renameTo('Loc', 'Location');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Merged "Loc" into "Location" on 1 scenario.');
      expect(['A', 'B', 'C'].map((name) => tagsOf(name).dimensions)).toEqual([
        { Location: 'SB' }, { Location: 'Austin' }, { Location: 'Goleta' },
      ]);
    });

    test('removing asks first, and Cancel changes nothing', () => {
      sample();
      renderForm();
      openManage();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "Location"' }));
      expect(within(dialog()).getByText('Remove "Location" from 4 scenarios?')).toBeInTheDocument();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
      expect(tagsOf('Austin married').dimensions.Location).toBe('Austin');

      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "Location"' }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Removed "Location" from 4 scenarios.');
      expect(stored().map((s: any) => s.tags?.dimensions)).toEqual([
        { Household: 'Single' }, { Household: 'Married' }, { Household: 'Single' }, {}, undefined,
      ]);
      // A scenario left with no tags keeps none.
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "idea"' }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      expect(tagsOf('Lisbon idea')).toBeUndefined();
    });

    test('refuses an empty name or a colon, and says why', () => {
      sample();
      renderForm();
      openManage();
      renameTo('idea', ' ');
      expect(within(dialog()).getByRole('alert')).toHaveTextContent('Type a new name.');
      fireEvent.change(within(dialog()).getByLabelText('New name for "idea"'), { target: { value: 'a: b' } });
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
      expect(within(dialog()).getByRole('alert')).toHaveTextContent("A name can't have a colon.");
      expect(tagsOf('Lisbon idea').labels).toEqual(['idea']);
    });

    test('filters and Group by follow a rename', () => {
      sample();
      renderForm();
      openLibrary();
      toggleFilter('Location', 'Austin');
      fireEvent.change(within(library()).getByLabelText('Group by'), { target: { value: 'Location' } });
      fireEvent.click(within(library()).getByRole('button', { name: 'Manage tags' }));
      renameTo('Location: Austin', 'ATX');
      renameTo('Location', 'City');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
      expect(shownNames()).toEqual(['Austin married', 'Austin single']);
      expect(within(library()).getByRole('button', { name: 'Filter by City: ATX' })).toBeInTheDocument();
      expect((within(library()).getByLabelText('Group by') as HTMLSelectElement).value).toBe('City');
      expect(groupHeadings()).toEqual([]);
      expect(within(library()).getByText('City: ATX', { selector: 'div' })).toBeInTheDocument();
    });

    test('typing again closes an open Merge question', () => {
      sample();
      renderForm();
      openManage();
      renameTo('Location: Lisbon', 'austin');
      expect(within(dialog()).getByRole('button', { name: 'Merge' })).toBeInTheDocument();
      fireEvent.change(within(dialog()).getByLabelText('New name for "Location: Lisbon"'), { target: { value: 'Porto' } });
      expect(within(dialog()).queryByRole('button', { name: 'Merge' })).toBeNull();
    });

    test('a label filter keeps its value when another tab respells it', () => {
      sample();
      renderForm();
      openLibrary();
      toggleFilter('Tag', 'idea');
      expect(shownNames()).toEqual(['Lisbon idea']);
      const list = stored().map((s: any) => (s.name === 'Lisbon idea' ? { ...s, tags: { ...s.tags, labels: ['Idea'] } } : s));
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: list }));
      fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
      expect(shownNames()).toEqual(['Lisbon idea']);
    });

    test('a filter keeps its value when a merge respells it', () => {
      seed([['A', { Location: 'Austin' }], ['B', { Loc: 'austin' }], ['C', { Loc: 'Lisbon' }]]);
      renderForm();
      openLibrary();
      toggleFilter('Loc', 'austin');
      expect(shownNames()).toEqual(['B']);
      fireEvent.click(within(library()).getByRole('button', { name: 'Manage tags' }));
      renameTo('Loc', 'Location');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
      expect(tagsOf('B').dimensions).toEqual({ Location: 'Austin' });
      expect(shownNames()).toEqual(['A', 'B']);
      expect(within(library()).getByRole('button', { name: 'Filter by Location: Austin' })).toBeInTheDocument();
    });

    test('the compare grid keeps renamed dimensions picked', () => {
      seed([
        ['A', { Household: 'Single', Location: 'Austin', Age: '60' }],
        ['B', { Household: 'Married', Location: 'Lisbon', Age: '65' }],
      ]);
      renderForm();
      openLibrary();
      const choice = (label: string) => (within(library()).getByLabelText(label) as HTMLSelectElement).value;
      fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
      fireEvent.change(within(library()).getByLabelText('Rows'), { target: { value: 'Location' } });
      fireEvent.change(within(library()).getByLabelText('Columns'), { target: { value: 'Age' } });
      fireEvent.change(within(library()).getByLabelText('Split by'), { target: { value: 'Household' } });
      fireEvent.click(within(library()).getByRole('button', { name: 'Manage tags' }));
      // New names that sort after the others, so the grid's first-choice
      // fallback would pick something else.
      renameTo('Location', 'Zone');
      renameTo('Household', 'Xhousehold');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
      expect([choice('Rows'), choice('Columns'), choice('Split by')]).toEqual(['Zone', 'Age', 'Xhousehold']);
    });

    test("choices stay picked when another tab changes a dimension's case", () => {
      seed([
        ['A', { Household: 'Single', Location: 'Austin', Age: '60' }],
        ['B', { Household: 'Married', Location: 'Lisbon', Age: '65' }],
      ]);
      renderForm();
      openLibrary();
      toggleFilter('Location', 'Austin');
      fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'Location' } });
      fireEvent.change(screen.getByLabelText('then'), { target: { value: 'Household' } });
      fireEvent.click(within(library()).getByRole('button', { name: 'Compare' }));
      fireEvent.change(within(library()).getByLabelText('Rows'), { target: { value: 'Location' } });
      fireEvent.change(within(library()).getByLabelText('Columns'), { target: { value: 'Household' } });
      fireEvent.change(within(library()).getByLabelText('Split by'), { target: { value: 'Age' } });

      // Another tab renames "Location" to "location", "Household" to "HOUSEHOLD" and "Age" to "AGE".
      const respelled = stored().map((s: any) => {
        const { Location, Household, Age } = s.tags.dimensions;
        return { ...s, tags: { ...s.tags, dimensions: { location: Location, HOUSEHOLD: Household, AGE: Age } } };
      });
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: respelled }));
      fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));

      expect(['Rows', 'Columns', 'Split by'].map((label) => (within(library()).getByLabelText(label) as HTMLSelectElement).value))
        .toEqual(['location', 'HOUSEHOLD', 'AGE']);
      fireEvent.click(within(library()).getByRole('button', { name: 'List' }));
      expect(shownNames()).toEqual(['A']);
      expect(within(library()).getByRole('button', { name: 'Filter by location: Austin' })).toBeInTheDocument();
      expect([screen.getByLabelText('Group by'), screen.getByLabelText('then')].map((el) => (el as HTMLSelectElement).value))
        .toEqual(['location', 'HOUSEHOLD']);
      // The chip still turns the filter off.
      toggleFilter('location', 'Austin');
      expect(shownNames()).toEqual(['A', 'B']);
    });

    test("a change applies to what's stored, and asks again if another tab changed the tags", () => {
      sample();
      renderForm();
      openManage();
      // Another tab saves two more scenarios, and no storage event comes here.
      const list = stored();
      const extra = (id: string, name: string, location: string) => ({
        ...list[1], id, name, tags: { dimensions: { Location: location }, labels: [] },
      });
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
        scenarios: [...list, extra('x1', 'Other Austin', 'Austin'), extra('x2', 'Other ATX', 'ATX')],
      }));

      // The dialog showed "Austin" on 2 scenarios, and "ATX" as a new value.
      renameTo('Location: Austin', 'ATX');
      expect(within(dialog()).getByRole('alert')).toHaveTextContent(
        'Another tab changed these tags. The list now shows them; check it and try again.'
      );
      expect(tagsOf('Austin married').dimensions.Location).toBe('Austin');
      expect(within(dialog()).getByRole('button', { name: 'Rename "Location: ATX"' })).toBeInTheDocument();

      // The rename field stays open. Now it's a merge, with the stored counts.
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
      expect(within(dialog()).getByText(
        '"Location: ATX" is already used by 1 scenario. Rename "Location: Austin" (3 scenarios) to it, so they are one value?'
      )).toBeInTheDocument();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      expect(['Austin married', 'Austin single', 'Other Austin', 'Other ATX'].map((name) => tagsOf(name).dimensions.Location))
        .toEqual(['ATX', 'ATX', 'ATX', 'ATX']);
      expect(stored()).toHaveLength(7);
    });

    test('a scenario whose spelling a merge changes gets a new tag time too', () => {
      seed([['A', { Loc: 'sb' }], ['B', { Location: 'SB' }]]);
      renderForm();
      openManage();
      renameTo('Loc', 'Location');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      const [a, b] = stored();
      expect([a.tags.dimensions, b.tags.dimensions]).toEqual([{ Location: 'sb' }, { Location: 'sb' }]);
      expect(b.tagsSavedAt > b.savedAt).toBe(true);
    });

    test('asks again when only the count, or only the merge, changed in storage', () => {
      sample();
      renderForm();
      openManage();
      const storeWithoutEvent = (change: (list: any[]) => any[]) =>
        window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: change(stored()) }));
      const refused = 'Another tab changed these tags. The list now shows them; check it and try again.';

      // Count only: another scenario now has "favorite" too.
      storeWithoutEvent((list) => list.map((s, i) => (i === 1 ? { ...s, tags: { ...s.tags, labels: ['favorite'] } } : s)));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "favorite"' }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      expect(within(dialog()).getByRole('alert')).toHaveTextContent(refused);
      expect(stored().filter((s: any) => s.tags?.labels.includes('favorite'))).toHaveLength(2);

      // Merge only: another scenario now has "Location: Porto".
      storeWithoutEvent((list) => list.map((s, i) => (i === 1 ? { ...s, tags: { ...s.tags, dimensions: { Location: 'Porto' } } } : s)));
      renameTo('Location: Lisbon', 'Porto');
      expect(within(dialog()).getByRole('alert')).toHaveTextContent(refused);
      expect(tagsOf('Lisbon idea').dimensions.Location).toBe('Lisbon');
    });

    test('checks a dimension merge again against storage when it is made', () => {
      seed([['A', { Loc: 'SB' }], ['B', { Location: 'Austin' }]]);
      renderForm();
      openManage();
      renameTo('Loc', 'Location');
      expect(within(dialog()).getByRole('button', { name: 'Merge' })).toBeInTheDocument();
      // Another tab gives A a "Location" value too, and no storage event comes here.
      const list = stored();
      list[0] = { ...list[0], tags: { dimensions: { Loc: 'SB', Location: 'Goleta' }, labels: [] } };
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: list }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Merge' }));
      expect(within(dialog()).getByRole('alert')).toHaveTextContent('Can\'t merge "Loc" into "Location": this scenario has a value for both: "A".');
      expect([tagsOf('A').dimensions, tagsOf('B').dimensions]).toEqual([{ Loc: 'SB', Location: 'Goleta' }, { Location: 'Austin' }]);
    });

    test('says why at the top when the tag is gone from storage', () => {
      sample();
      renderForm();
      openManage();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "idea"' }));
      const list = stored().map((s: any) => (s.name === 'Lisbon idea' ? { ...s, tags: { ...s.tags, labels: [] } } : s));
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: list }));
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      expect(within(dialog()).queryByRole('button', { name: 'Remove "idea"' })).toBeNull();
      expect(within(dialog()).getByRole('alert')).toHaveTextContent('Another tab changed these tags.');
    });

    test('an open question shows the count as it is now', () => {
      sample();
      renderForm();
      openManage();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove "favorite"' }));
      expect(within(dialog()).getByText('Remove "favorite" from 1 scenario?')).toBeInTheDocument();
      const list = stored();
      list[1] = { ...list[1], tags: { ...list[1].tags, labels: ['favorite'] } };
      window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: list }));
      fireEvent(window, new StorageEvent('storage', { key: 'pretire.savedScenarios.v1' }));
      expect(within(dialog()).getByText('Remove "favorite" from 2 scenarios?')).toBeInTheDocument();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Removed "favorite" from 2 scenarios.');
    });

    test('keeps the picked scenario picked', () => {
      sample();
      renderForm();
      fireEvent.change(screen.getByLabelText('Saved scenarios'), { target: { value: 's1' } });
      openManage();
      renameTo('Household: Married', 'Wed');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
      expect((screen.getByLabelText('Saved scenarios') as HTMLSelectElement).selectedOptions[0].text).toBe('Austin married');
      expect(screen.getByLabelText('Tags of Austin married')).toHaveTextContent('Household: Wed');
    });
  });

  test('with nothing saved, says how to start', () => {
    renderForm();
    openLibrary();
    expect(within(library()).getByText(/No saved scenarios yet/)).toBeInTheDocument();
    expect(within(library()).getByText('Tag scenarios to filter them.')).toBeInTheDocument();
  });
});

describe('MonteCarloForm result summaries', () => {
  // A fetcher the test drives: each run goes submitting, then idle with a
  // response. Half the futures run out of money; with no work income there's
  // no ready year, so a summary reads "50% · already retired".
  const startYear = new Date().getFullYear() + 1;
  const response = (results = [[{ balance: 1 }], [{ balance: -1 }]]) => ({
    mode: 'ready',
    startYear,
    endYear: startYear + 40,
    confidence: 90,
    results,
    deterministicResult: results[0],
  });
  // Every future runs out of money: a different result from the default.
  const allFail = [[{ balance: -1 }], [{ balance: -1 }]];
  const FormWithRuns = ({ fetcher }: { fetcher: any }) => {
    const [confidence, setConfidence] = useState(90);
    return <MonteCarloForm fetcher={fetcher} confidence={confidence} setConfidence={setConfidence} />;
  };
  const renderWithRuns = () => {
    const submit = jest.fn();
    let fetcher: any = { state: 'idle', submit };
    // The fetcher is page state, as with the real router, so a test can change
    // it inside another event and have both land in one React update.
    let setPageFetcher: (next: any) => void = () => {};
    const Page = () => {
      const [pageFetcher, setState] = useState(fetcher);
      setPageFetcher = setState;
      return (
        <form id="monte-carlo-form">
          <FormWithRuns fetcher={pageFetcher} />
        </form>
      );
    };
    const { container } = render(<Page />);
    const form = container.querySelector('form') as HTMLFormElement;
    // Call inside an event handler to batch it with that event's updates.
    const setFetcherNow = (next: any) => {
      fetcher = { submit, ...next };
      setPageFetcher(fetcher);
    };
    const setFetcher = (next: any) => act(() => setFetcherNow(next));
    // As the Run button does: submit the form, then the results come back.
    const startRun = () => {
      fireEvent.submit(form);
      setFetcher({ state: 'submitting', data: fetcher.data });
    };
    const finishRun = (results?: Array<Array<{ balance: number }>>) =>
      setFetcher({ state: 'idle', data: response(results) });
    const run = (results?: Array<Array<{ balance: number }>>) => {
      startRun();
      finishRun(results);
    };
    return { form, run, startRun, finishRun, setFetcher, setFetcherNow, submit, fetcherData: () => fetcher.data };
  };
  const balance = (form: HTMLFormElement) => form.querySelector('[name="startingBalance"]') as HTMLInputElement;
  const saveAs = (name: string) => {
    fireEvent.click(screen.getByText('Save as new…'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Save scenario' }));
  };
  const stored = () => JSON.parse(window.localStorage.getItem('pretire.savedScenarios.v1')!).scenarios;
  const ranSummary = { mode: 'ready', successRate: 0.5, alreadyRetired: true, confidence: 90, startYear };

  test('saving keeps the last run with the scenario, only if it ran these settings', () => {
    const { form, run } = renderWithRuns();
    saveAs('Before running');
    expect(stored()[0].summary).toBeUndefined();
    run();
    saveAs('After running');
    fireEvent.change(balance(form), { target: { value: '42' } });
    saveAs('Edited since');

    const [, after, edited] = stored();
    expect(after.summary).toEqual({ ...ranSummary, fingerprint: settingsFingerprint(after.settings) });
    expect(edited.summary).toBeUndefined();
  });

  test('a changed desired success rate still saves the run, at the new rate', () => {
    const { run } = renderWithRuns();
    run();
    const rate = screen.getByRole('spinbutton', { name: 'Desired success rate' });
    fireEvent.change(rate, { target: { value: '75' } });
    fireEvent.blur(rate);
    saveAs('At 75');
    const [saved] = stored();
    expect(saved.settings.retirement.confidence).toBe('75');
    expect(saved.summary).toEqual({ ...ranSummary, confidence: 75, fingerprint: settingsFingerprint(saved.settings) });
  });

  test('Save keeps the results of a run of the settings being saved', () => {
    const { form, run } = renderWithRuns();
    saveAs('Plan');
    fireEvent.change(balance(form), { target: { value: '42' } });
    run(allFail);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const [saved] = stored();
    expect(saved.settings.startingBalance).toBe('42');
    expect(saved.summary).toEqual({ ...ranSummary, successRate: 0, fingerprint: settingsFingerprint(saved.settings) });
  });

  test('Save drops results that no longer match the settings', () => {
    const { form, run } = renderWithRuns();
    run();
    saveAs('Plan');
    expect(stored()[0].summary).toBeDefined();
    fireEvent.change(balance(form), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(stored()[0].summary).toBeUndefined();
  });

  test('running the picked scenario as saved keeps its results, without counting as a save', () => {
    const { form, run } = renderWithRuns();
    saveAs('Plan');
    const { savedAt } = stored()[0];
    run();
    expect(stored()[0].summary).toEqual({ ...ranSummary, fingerprint: settingsFingerprint(stored()[0].settings) });
    expect(stored()[0].savedAt).toBe(savedAt);

    // Edited and run again, with different results: those aren't the saved scenario's.
    const kept = stored()[0].summary;
    fireEvent.change(balance(form), { target: { value: '42' } });
    run(allFail);
    expect(stored()[0].summary).toEqual(kept);
  });

  test("picking a scenario during a run keeps that scenario's own results, not a later edited run's", async () => {
    const { form, run, startRun, finishRun, submit } = renderWithRuns();
    saveAs('First');
    fireEvent.change(balance(form), { target: { value: '777' } });
    saveAs('Second');
    const select = screen.getByLabelText('Saved scenarios') as HTMLSelectElement;

    // A run starts, and First is picked before it finishes. Picking submits
    // again, which replaces the run in progress.
    startRun();
    fireEvent.change(select, { target: { value: stored()[0].id } });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    finishRun();
    expect(stored()[0].summary).toEqual({ ...ranSummary, fingerprint: settingsFingerprint(stored()[0].settings) });
    const kept = stored()[0].summary;

    // Edited, then run with different results: not First's.
    fireEvent.change(balance(form), { target: { value: '42' } });
    run(allFail);
    expect(stored()[0].summary).toEqual(kept);
    expect(stored()[1].summary).toBeUndefined();
  });

  test('a run that fails keeps nothing', () => {
    const { form, run, startRun, setFetcher, fetcherData } = renderWithRuns();
    run();
    saveAs('Plan');
    const kept = stored()[0].summary;
    const previous = fetcherData();

    // Edited, then the run fails: the page keeps the previous results, which
    // aren't the edited settings'.
    fireEvent.change(balance(form), { target: { value: '42' } });
    startRun();
    setFetcher({ state: 'idle', data: previous });
    expect(stored()[0].summary).toEqual(kept);
    saveAs('Edited');
    expect(stored()[1].summary).toBeUndefined();

    // Or no results come back at all.
    startRun();
    setFetcher({ state: 'idle', data: undefined });
    expect(stored()[1].summary).toBeUndefined();
  });

  test("a pick's run still counts when the last run's results land in the same update", async () => {
    const { form, startRun, setFetcher, setFetcherNow, submit, fetcherData } = renderWithRuns();
    saveAs('First');
    fireEvent.change(balance(form), { target: { value: '777' } });
    saveAs('Second');
    const select = screen.getByLabelText('Saved scenarios') as HTMLSelectElement;

    startRun();
    // The running run's results land in the same React update as First's pick.
    select.addEventListener('change', () => setFetcherNow({ state: 'idle', data: response() }), { once: true });
    fireEvent.change(select, { target: { value: stored()[0].id } });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    // The pick's run starts and finishes, with different results.
    setFetcher({ state: 'submitting', data: fetcherData() });
    setFetcher({ state: 'idle', data: response(allFail) });
    expect(stored()[0].summary).toMatchObject({ successRate: 0 });
  });

  test("a pick's run counts even when the page never shows it as running", async () => {
    const { form, run, setFetcher, submit } = renderWithRuns();
    saveAs('First');
    fireEvent.change(balance(form), { target: { value: '777' } });
    saveAs('Second');
    run();
    const select = screen.getByLabelText('Saved scenarios') as HTMLSelectElement;

    fireEvent.change(select, { target: { value: stored()[0].id } });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    // A quick run starts and finishes within one update: the fetcher goes
    // from idle straight to idle with new results.
    setFetcher({ state: 'idle', data: response(allFail) });
    expect(stored()[0].summary).toMatchObject({ successRate: 0 });
  });

  test("a run doesn't bring back a scenario another tab deleted, or fail when the browser refuses", () => {
    const { run } = renderWithRuns();
    saveAs('Plan');
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({ scenarios: [] }));
    run();
    expect(stored()).toEqual([]);

    saveAs('Again');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    run();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('an older saved scenario keeps its results when picked and run, though the form reads it back differently', async () => {
    // From before retirement was a setting, with no rows where the form shows a blank one.
    const settings = {
      startingBalance: '800000', monthlyExpenses: '-3000', endYear: '2080', jobs: [], life_events: [],
      inflation: { averageAnnualReturnPercentage: '2', standardDeviationPercentage: '1' }, asset_classes: [],
    };
    window.localStorage.setItem('pretire.savedScenarios.v1', JSON.stringify({
      scenarios: [{ id: 'old', name: 'Old file', savedAt: '2026-01-01T00:00:00.000Z', settings }],
    }));
    const { run } = renderWithRuns();
    const select = screen.getByLabelText('Saved scenarios') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'old' } });
    run();
    expect(stored()[0].summary).toEqual({ ...ranSummary, fingerprint: settingsFingerprint(settings) });
    expect(stored()[0].settings).toEqual(settings);
  });

  test('editing tags keeps the results', () => {
    const { run } = renderWithRuns();
    run();
    saveAs('Plan');
    fireEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'favorite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(stored()[0]).toMatchObject({ tags: { labels: ['favorite'] }, summary: ranSummary });
  });
});

describe('dollar formatters', () => {
  test.each([
    [0, '$0'],
    [0.5, '$0.5'],
    [4, '$4'],
    [-4000, '-$4K'],
    [855782.5, '$856K'],
    [1455153418.05, '$1.46B'],
    [2.5e12, '$2.5T'],
  ])('compactDollarFormatter(%p) is %p', (value, label) => {
    expect(compactDollarFormatter(value)).toBe(label);
  });

  test.each([
    // A narrow range: three significant digits would give $1M, $1.03M, $1.05M...
    [[1000000, 1025000, 1050000, 1075000, 1100000], ['$1.000M', '$1.025M', '$1.050M', '$1.075M', '$1.100M']],
    [[0, 30e6, 60e6, 90e6, 120e6], ['$0', '$30M', '$60M', '$90M', '$120M']],
    [[0, 250000, 500000, 750000, 1000000], ['$0', '$0.25M', '$0.50M', '$0.75M', '$1.00M']],
    [[-500000, 0, 500000], ['-$500K', '$0', '$500K']],
    [[0, 1, 2, 3, 4], ['$0', '$1', '$2', '$3', '$4']],
  ])('axisDollarFormatter labels %p as %p', (ticks, labels) => {
    expect(ticks.map(axisDollarFormatter(ticks))).toEqual(labels);
  });
});
