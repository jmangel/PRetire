import {
  STORAGE_KEY,
  loadScenarios,
  mergeScenarios,
  scenariosFromBackup,
  storeScenarios,
  toBackup,
} from './savedScenarios';

type Settings = { balance: string };
const isSettings = (value: unknown): value is Settings =>
  !!value && typeof (value as Settings).balance === 'string';
const scenario = (id: string, balance = '1') => ({
  id,
  name: `Scenario ${id}`,
  savedAt: '2026-10-24T00:00:00.000Z',
  settings: { balance },
});

afterEach(() => {
  window.localStorage.clear();
  jest.restoreAllMocks();
});

describe('loadScenarios', () => {
  test('round-trips what storeScenarios wrote', () => {
    const saved = { scenarios: [scenario('a')], lastBackupAt: '2026-10-01T00:00:00.000Z' };
    expect(storeScenarios(saved)).toBe(true);
    expect(loadScenarios(isSettings)).toEqual(saved);
  });

  test('is empty when nothing is stored, or what is stored is not scenarios', () => {
    expect(loadScenarios(isSettings)).toEqual({ scenarios: [] });
    window.localStorage.setItem(STORAGE_KEY, 'not json');
    expect(loadScenarios(isSettings)).toEqual({ scenarios: [] });
    window.localStorage.setItem(STORAGE_KEY, '{"scenarios": 3}');
    expect(loadScenarios(isSettings)).toEqual({ scenarios: [] });
  });

  test('drops scenarios whose settings are not valid', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ scenarios: [scenario('a'), { ...scenario('b'), settings: {} }] })
    );
    expect(loadScenarios(isSettings).scenarios.map((s) => s.id)).toEqual(['a']);
  });

  test('is empty, not an error, when storage is blocked', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(loadScenarios(isSettings)).toEqual({ scenarios: [] });
  });
});

test('storeScenarios reports when the browser refuses', () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  expect(storeScenarios({ scenarios: [scenario('a')] })).toBe(false);
});

describe('backups', () => {
  test('a backup reads back as its scenarios; other files are not backups', () => {
    const backup = toBackup({ scenarios: [scenario('a')], lastBackupAt: 'x' });
    expect(scenariosFromBackup(JSON.parse(JSON.stringify(backup)), isSettings)).toEqual([scenario('a')]);
    expect(scenariosFromBackup({ balance: '1' }, isSettings)).toBeNull();
    expect(scenariosFromBackup(null, isSettings)).toBeNull();
  });

  const at = (id: string, savedAt: string, name = `Scenario ${id}`) => ({
    ...scenario(id, savedAt),
    name,
    savedAt,
  });
  const EARLY = '2026-10-01T00:00:00.000Z';
  const LATE = '2026-10-20T00:00:00.000Z';

  test('matches by ID: the newer copy wins, and the rest are kept', () => {
    const result = mergeScenarios(
      { scenarios: [at('a', EARLY), at('b', LATE), at('c', EARLY)], lastBackupAt: 'x' },
      [at('a', LATE), at('b', EARLY), at('d', EARLY)]
    );
    expect(result.saved.scenarios.map((s) => [s.id, s.savedAt])).toEqual([
      ['a', LATE],
      ['b', LATE],
      ['c', EARLY],
      ['d', EARLY],
    ]);
    expect(result).toMatchObject({ added: 1, updated: 1, keptNewer: 1, unchanged: 0, renamed: 0 });
    expect(result.saved.lastBackupAt).toBe('x');
  });

  test('restoring the same backup again changes nothing', () => {
    const backup = [at('a', EARLY), at('b', EARLY)];
    const once = mergeScenarios({ scenarios: [] }, backup);
    const twice = mergeScenarios(once.saved, backup);
    expect(twice.saved).toEqual(once.saved);
    expect(twice).toMatchObject({ added: 0, updated: 0, keptNewer: 0, unchanged: 2 });
  });

  test('a new scenario with a taken name gets "(restored)" added', () => {
    const result = mergeScenarios(
      { scenarios: [at('a', EARLY, 'Lean'), at('b', EARLY, 'Lean (restored)')] },
      [at('c', EARLY, 'Lean'), at('d', EARLY, 'Lean'), at('e', EARLY, 'Comfortable')]
    );
    expect(result.saved.scenarios.map((s) => s.name)).toEqual([
      'Lean',
      'Lean (restored)',
      'Lean (restored 2)',
      'Lean (restored 3)',
      'Comfortable',
    ]);
    expect(result).toMatchObject({ added: 3, renamed: 2 });
  });

  test('an updated copy renamed elsewhere to a taken name gets "(restored)" too', () => {
    const result = mergeScenarios(
      { scenarios: [at('a', EARLY, 'Lean'), at('b', EARLY, 'Comfortable')] },
      [at('a', LATE, 'Comfortable')]
    );
    expect(result.saved.scenarios.map((s) => s.name)).toEqual(['Comfortable (restored)', 'Comfortable']);
    expect(result).toMatchObject({ updated: 1, renamed: 1 });
  });

  test('an updated copy keeps its own name', () => {
    const result = mergeScenarios({ scenarios: [at('a', EARLY, 'Lean')] }, [at('a', LATE, 'Lean')]);
    expect(result.saved.scenarios[0].name).toBe('Lean');
    expect(result.renamed).toBe(0);
  });
});

describe('tags saved at their own time', () => {
  const EARLY = '2026-10-01T00:00:00.000Z';
  const MID = '2026-10-10T00:00:00.000Z';
  const LATE = '2026-10-20T00:00:00.000Z';
  const married = { dimensions: { Household: 'Married' }, labels: [] };
  const single = { dimensions: { Household: 'Single' }, labels: [] };
  const copy = (balance: string, savedAt: string, tags: typeof married, tagsTime?: string, name = 'Plan') => ({
    id: 'a', name, savedAt, settings: { balance }, tags, ...(tagsTime ? { tagsSavedAt: tagsTime } : {}),
  });

  test('a backup whose tags were edited later brings the tags, not its older settings', () => {
    // Here: settings saved LATE, tags EARLY. Backup: settings EARLY, tags edited at MID.
    const here = copy('2', LATE, married, EARLY);
    const backup = copy('1', EARLY, single, MID);
    const result = mergeScenarios({ scenarios: [here] }, [backup]);
    expect(result.saved.scenarios[0]).toEqual({ ...here, tags: single, tagsSavedAt: MID });
    expect(result).toMatchObject({ updated: 1, keptNewer: 0 });
  });

  test('a backup with newer settings brings them, its name and results, and keeps newer tags here', () => {
    const summary = { mode: 'ready' as const, successRate: 0.9, confidence: 90, fingerprint: 'x' };
    const here = copy('1', EARLY, married, LATE, 'Old name');
    const backup = { ...copy('2', MID, single, undefined, 'New name'), summary };
    const [merged] = mergeScenarios({ scenarios: [here] }, [backup]).saved.scenarios;
    expect(merged).toEqual({ id: 'a', name: 'New name', savedAt: MID, settings: { balance: '2' }, summary, tags: married, tagsSavedAt: LATE });
  });

  test('a scenario saved before tags had their own time counts its tags as saved with the settings', () => {
    // Neither copy has tagsSavedAt: the newer copy wins whole, as before.
    const result = mergeScenarios({ scenarios: [copy('1', EARLY, married)] }, [copy('2', LATE, single)]);
    expect(result.saved.scenarios[0]).toEqual(copy('2', LATE, single));
    // A tag edit here after an old backup's save keeps the tags here.
    const edited = copy('1', EARLY, married, LATE);
    const kept = mergeScenarios({ scenarios: [edited] }, [copy('2', MID, single)]);
    expect(kept.saved.scenarios[0]).toEqual({ ...copy('2', MID, single), tags: married, tagsSavedAt: LATE });
  });

  test('older parts in the backup change nothing, and the same parts count as unchanged', () => {
    const here = copy('2', LATE, married, LATE);
    expect(mergeScenarios({ scenarios: [here] }, [copy('1', EARLY, single, MID)])).toMatchObject({ keptNewer: 1, updated: 0 });
    expect(mergeScenarios({ scenarios: [here] }, [here])).toMatchObject({ unchanged: 1, updated: 0, keptNewer: 0 });
    expect(mergeScenarios({ scenarios: [here] }, [copy('1', EARLY, single, MID)]).saved.scenarios[0]).toEqual(here);
  });

  test('restoring the merged copy again changes nothing', () => {
    const once = mergeScenarios({ scenarios: [copy('2', LATE, married, EARLY)] }, [copy('1', EARLY, single, MID)]);
    const twice = mergeScenarios(once.saved, [copy('1', EARLY, single, MID)]);
    expect(twice.saved).toEqual(once.saved);
    // Its settings here are still newer than the backup's.
    expect(twice).toMatchObject({ updated: 0, keptNewer: 1 });
  });

  test("a backup with newer tags and the same settings also brings its results when there are none here", () => {
    const summary = { mode: 'ready' as const, successRate: 0.9, confidence: 90, fingerprint: 'x' };
    const here = copy('1', EARLY, married);
    const backup = { ...copy('1', EARLY, single, MID), summary };
    const once = mergeScenarios({ scenarios: [here] }, [backup]);
    expect(once.saved.scenarios[0]).toEqual({ ...here, tags: single, tagsSavedAt: MID, summary });
    // So a second restore of the same file has nothing left to bring.
    expect(mergeScenarios(once.saved, [backup]).saved).toEqual(once.saved);
  });

  test('with the same settings and newer tags here, a restore still brings the results only the backup has', () => {
    const summary = { mode: 'ready' as const, successRate: 0.9, confidence: 90, fingerprint: 'x' };
    const here = copy('1', EARLY, married, MID);
    const result = mergeScenarios({ scenarios: [here] }, [{ ...copy('1', EARLY, single), summary }]);
    expect(result.saved.scenarios[0]).toEqual({ ...here, summary });
    expect(result).toMatchObject({ keptNewer: 1, updated: 0 });
  });

  test('tagsSavedAt is kept when stored and loaded, and dropped if it is not text', () => {
    const scenarios = [{ ...copy('1', EARLY, married, LATE) }, { ...copy('1', EARLY, married), id: 'b', name: 'B', tagsSavedAt: 5 }];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ scenarios }));
    const loaded = loadScenarios(isSettings).scenarios;
    expect(loaded[0].tagsSavedAt).toBe(LATE);
    expect('tagsSavedAt' in loaded[1]).toBe(false);
  });
});

describe('tags', () => {
  test('are kept when stored and loaded, and scenarios without them load as before', () => {
    const tagged = { ...scenario('a'), tags: { dimensions: { Household: 'Married' }, labels: ['favorite'] } };
    storeScenarios({ scenarios: [tagged, scenario('b')] });
    expect(loadScenarios(isSettings).scenarios).toEqual([tagged, scenario('b')]);
  });

  test('unusable tags are dropped without losing the scenario', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ scenarios: [{ ...scenario('a'), tags: 'Household: Married' }] }));
    expect(loadScenarios(isSettings).scenarios).toEqual([scenario('a')]);
  });

  test('travel in backups', () => {
    const tagged = { ...scenario('a'), tags: { dimensions: { Location: 'Austin' }, labels: [] } };
    const backup = JSON.parse(JSON.stringify(toBackup({ scenarios: [tagged] })));
    expect(scenariosFromBackup(backup, isSettings)).toEqual([tagged]);
  });

  test('restored in another case join the spelling already here', () => {
    const here = { ...scenario('a'), tags: { dimensions: { Household: 'Married' }, labels: ['favorite'] } };
    const restored = { ...scenario('b'), tags: { dimensions: { household: 'MARRIED', location: 'Austin' }, labels: ['Favorite'] } };
    const { saved } = mergeScenarios({ scenarios: [here] }, [restored]);
    expect(saved.scenarios[1].tags).toEqual({ dimensions: { Household: 'Married', location: 'Austin' }, labels: ['favorite'] });
  });

  test('a newer restored copy in another case keeps the spelling of the scenarios here', () => {
    const a = { ...scenario('a'), tags: { dimensions: { Household: 'Married' }, labels: [] } };
    const b = { ...scenario('b'), tags: { dimensions: { Household: 'Single' }, labels: [] } };
    const newerA = { ...a, savedAt: '2026-10-25T00:00:00.000Z', tags: { dimensions: { household: 'married' }, labels: [] } };
    const { saved, updated } = mergeScenarios({ scenarios: [a, b] }, [newerA]);
    expect(updated).toBe(1);
    expect(saved.scenarios.map((s) => s.tags)).toEqual([
      { dimensions: { Household: 'Married' }, labels: [] },
      { dimensions: { Household: 'Single' }, labels: [] },
    ]);
  });

  test('load with one spelling per dimension, value and label', () => {
    storeScenarios({
      scenarios: [
        { ...scenario('a'), tags: { dimensions: { Household: 'Married' }, labels: [] } },
        { ...scenario('b'), tags: { dimensions: { household: 'married' }, labels: [] } },
      ],
    });
    expect(loadScenarios(isSettings).scenarios[1].tags).toEqual({ dimensions: { Household: 'Married' }, labels: [] });
  });
});

describe('result summaries', () => {
  const summary = { mode: 'ready' as const, successRate: 0.9, medianReadyYear: 2040, confidence: 90, fingerprint: '1:abc' };

  test('are kept when stored and loaded, and travel in backups', () => {
    const withSummary = { ...scenario('a'), summary };
    storeScenarios({ scenarios: [withSummary] });
    expect(loadScenarios(isSettings).scenarios).toEqual([withSummary]);
    const backup = JSON.parse(JSON.stringify(toBackup({ scenarios: [withSummary] })));
    expect(scenariosFromBackup(backup, isSettings)).toEqual([withSummary]);
  });

  test('an unusable summary is dropped without losing the scenario', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ scenarios: [{ ...scenario('a'), summary: { successRate: 'high' } }] }));
    expect(loadScenarios(isSettings).scenarios).toEqual([scenario('a')]);
  });

  test("a restore adds a backup's results to the same save that has none here", () => {
    const here = scenario('a');
    const { saved, unchanged } = mergeScenarios({ scenarios: [here] }, [{ ...here, summary }]);
    expect(unchanged).toBe(1);
    expect(saved.scenarios[0].summary).toEqual(summary);

    const other = { ...summary, successRate: 0.5 };
    expect(mergeScenarios({ scenarios: [{ ...here, summary: other }] }, [{ ...here, summary }]).saved.scenarios[0].summary)
      .toEqual(other);
  });
});
