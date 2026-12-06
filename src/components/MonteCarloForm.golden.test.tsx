/* eslint-disable testing-library/no-container, testing-library/no-node-access --
   These tests compare what the form submits, keyed by each field's name. */
import fs from 'fs';
import path from 'path';
import { useState } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import MonteCarloForm from './MonteCarloForm';
import { SavedSettings, migrateSettings } from '../calculators/Settings';
import { formDataFor } from '../calculators/golden/formDataFor';

/*
 * The golden tests simulate each scenario from formDataFor's copy of what
 * the form submits, without rendering the form. This checks that copy: it
 * imports each scenario into the real form and compares what the form
 * submits. Otherwise a change to the form and the copy together would go
 * untested.
 */

const SCENARIOS_DIR = path.join(__dirname, '../calculators/golden/scenarios');
const scenarioNames = fs
  .readdirSync(SCENARIOS_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

const FormWithSuccessRate = () => {
  const [confidence, setConfidence] = useState(90);
  return (
    <MonteCarloForm fetcher={{ state: 'idle', submit: jest.fn() } as any} confidence={confidence} setConfidence={setConfidence} />
  );
};

/** Each field's values, in order. Fields with different names may come in any order. */
const fieldValues = (formData: FormData) => {
  const values: Record<string, string[]> = {};
  formData.forEach((value, key) => {
    (values[key] ??= []).push(String(value));
  });
  return values;
};

afterEach(() => {
  window.localStorage.clear();
});

describe('the golden tests submit what the form submits', () => {
  test.each(scenarioNames)('%s', async (name) => {
    const text = fs.readFileSync(path.join(SCENARIOS_DIR, `${name}.json`), 'utf8');
    const settings: SavedSettings = JSON.parse(text);
    const { container } = render(
      <form id="monte-carlo-form">
        <FormWithSuccessRate />
      </form>
    );
    const form = container.querySelector('form') as HTMLFormElement;

    const input = form.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([text], `${name}.json`, { type: 'application/json' })] } });

    const expected = fieldValues(formDataFor(migrateSettings(settings)));
    await waitFor(() => expect(fieldValues(new FormData(form))).toEqual(expected));
  });
});
