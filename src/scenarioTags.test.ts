import {
  NO_VALUE,
  ScenarioTags,
  addTag,
  cleanTags,
  emptyFilters,
  emptyTags,
  filtersInUse,
  groupByDimensions,
  matchesFilters,
  withSharedSpelling,
  parseTag,
  removeDimension,
  removeLabel,
  sameDimensionTags,
  suggestTags,
  tagVocabulary,
  TagChange,
  applyTagChange,
  describeTagChange,
  tagChangeProblem,
  tagCounts,
  tagMergeTarget,
  dimensionAfter,
  filtersAfter,
  valueOf,
} from './scenarioTags';

const tags = (dimensions: Record<string, string>, labels: string[] = []): ScenarioTags => ({ dimensions, labels });
const scenarios = [
  { name: 'SB single', tags: tags({ Household: 'Single', Location: 'Santa Barbara' }, ['favorite']) },
  { name: 'Austin married', tags: tags({ Household: 'Married', Location: 'Austin' }) },
  { name: 'Austin single', tags: tags({ Household: 'Single', Location: 'Austin' }, ['idea']) },
  { name: 'Untagged' },
  { name: 'Lisbon', tags: tags({ Location: 'Lisbon' }) },
];
const vocabulary = tagVocabulary(scenarios);

describe('cleanTags', () => {
  test('keeps usable tags, trimmed, without duplicate labels', () => {
    expect(cleanTags({ dimensions: { ' Household ': ' Married ' }, labels: ['fav', 'FAV', ' x '] }))
      .toEqual(tags({ Household: 'Married' }, ['fav', 'x']));
  });

  test('drops what it cannot use', () => {
    expect(cleanTags(null)).toBeUndefined();
    expect(cleanTags('Household: Married')).toBeUndefined();
    expect(cleanTags({ dimensions: { Household: 3, '': 'x', Location: '' }, labels: 'nope' })).toEqual(emptyTags());
  });
});

describe('tagVocabulary', () => {
  test('lists every dimension with its values, and every label, sorted', () => {
    expect(vocabulary).toEqual({
      dimensions: [
        { name: 'Household', values: ['Married', 'Single'] },
        { name: 'Location', values: ['Austin', 'Lisbon', 'Santa Barbara'] },
      ],
      labels: ['favorite', 'idea'],
    });
  });
});

describe('parseTag', () => {
  test('reads "Dimension: value" and plain labels', () => {
    expect(parseTag('Career: Go freelance', vocabulary)).toEqual({ kind: 'dimension', dimension: 'Career', value: 'Go freelance' });
    expect(parseTag('  draft ', vocabulary)).toEqual({ kind: 'label', label: 'draft' });
  });

  test('matches existing dimensions, values and labels whatever the case', () => {
    expect(parseTag('household:married', vocabulary)).toEqual({ kind: 'dimension', dimension: 'Household', value: 'Married' });
    expect(parseTag('FAVORITE', vocabulary)).toEqual({ kind: 'label', label: 'favorite' });
  });

  test('ignores a missing dimension or value', () => {
    expect(parseTag('Household:', vocabulary)).toBeNull();
    expect(parseTag(': Married', vocabulary)).toBeNull();
    expect(parseTag('   ', vocabulary)).toBeNull();
  });

  test('refuses "(none)" as a value, since filters use it for no value', () => {
    expect(parseTag('Household: (none)', vocabulary)).toBeNull();
    expect(parseTag('Household: (NONE) ', vocabulary)).toBeNull();
    expect(suggestTags('Household: (none)', vocabulary, emptyTags())).toEqual([]);
    expect(cleanTags({ dimensions: { Household: '(none)', Location: 'Austin' }, labels: [] }))
      .toEqual({ dimensions: { Location: 'Austin' }, labels: [] });
  });
});

describe('adding and removing tags', () => {
  test('a dimension tag replaces that dimension in place, whatever the case typed', () => {
    const start = tags({ Household: 'Single', Location: 'Austin' });
    const changed = addTag(start, { kind: 'dimension', dimension: 'household', value: 'Married' });
    expect(changed).toEqual(tags({ household: 'Married', Location: 'Austin' }));
    expect(Object.keys(changed.dimensions)).toEqual(['household', 'Location']);
    expect(Object.keys(addTag(start, { kind: 'dimension', dimension: 'Career', value: 'x' }).dimensions))
      .toEqual(['Household', 'Location', 'Career']);
  });

  test('a label already there is not added twice', () => {
    const start = tags({}, ['favorite']);
    expect(addTag(start, { kind: 'label', label: 'Favorite' })).toBe(start);
    expect(addTag(start, { kind: 'label', label: 'idea' })).toEqual(tags({}, ['favorite', 'idea']));
  });

  test('removes a dimension or a label', () => {
    const start = tags({ Household: 'Single', Location: 'Austin' }, ['a', 'b']);
    expect(removeDimension(start, 'Household')).toEqual(tags({ Location: 'Austin' }, ['a', 'b']));
    expect(removeLabel(start, 'a')).toEqual(tags({ Household: 'Single', Location: 'Austin' }, ['b']));
  });
});

describe('sameDimensionTags', () => {
  test('compares dimension tags only, ignoring labels and case', () => {
    expect(sameDimensionTags(tags({ Household: 'Married' }, ['x']), tags({ Household: 'married' }))).toBe(true);
    expect(sameDimensionTags(tags({ Household: 'Married' }), tags({ Household: 'Married', Location: 'Austin' }))).toBe(false);
    expect(sameDimensionTags(undefined, tags({}))).toBe(true);
  });
});

describe('suggestTags', () => {
  test('with nothing typed, suggests dimensions the scenario does not have yet', () => {
    expect(suggestTags('', vocabulary, tags({ Household: 'Single' })).map((s) => s.label)).toEqual(['Location: …']);
  });

  test('after a colon, suggests that dimension\'s values, then a new one', () => {
    expect(suggestTags('location: a', vocabulary, emptyTags()).map((s) => [s.text, s.isNew]))
      .toEqual([['Location: Austin', false], ['Location: a', true]]);
    expect(suggestTags('Location: Austin', vocabulary, emptyTags()).map((s) => s.text)).toEqual(['Location: Austin']);
    expect(suggestTags('Pets: Dog', vocabulary, emptyTags())).toEqual([
      { text: 'Pets: Dog', label: 'Pets: Dog', isNew: true },
    ]);
  });

  test("leaves out the value the scenario already has", () => {
    expect(suggestTags('Location: ', vocabulary, tags({ Location: 'Austin' })).map((s) => s.text))
      .toEqual(['Location: Lisbon', 'Location: Santa Barbara']);
    expect(suggestTags('location: austin', vocabulary, tags({ Location: 'Austin' }))).toEqual([]);
  });

  test('without a colon, suggests dimensions and labels that start with it, then a new label', () => {
    expect(suggestTags('i', vocabulary, emptyTags()).map((s) => [s.text, s.isNew])).toEqual([['idea', false], ['i', true]]);
    expect(suggestTags('ho', vocabulary, emptyTags())[0]).toMatchObject({ text: 'Household: ', completesDimension: true });
    expect(suggestTags('idea', vocabulary, emptyTags()).map((s) => s.text)).toEqual(['idea']);
  });
});

describe('matchesFilters', () => {
  test('any value within a dimension, every dimension, any label', () => {
    const austinOrLisbon = { dimensions: { Location: ['Austin', 'Lisbon'] }, labels: [] };
    expect(scenarios.filter((s) => matchesFilters(s.tags, austinOrLisbon)).map((s) => s.name))
      .toEqual(['Austin married', 'Austin single', 'Lisbon']);

    const singleInAustin = { dimensions: { Location: ['Austin'], Household: ['Single'] }, labels: [] };
    expect(scenarios.filter((s) => matchesFilters(s.tags, singleInAustin)).map((s) => s.name)).toEqual(['Austin single']);

    const ideas = { dimensions: {}, labels: ['idea'] };
    expect(scenarios.filter((s) => matchesFilters(s.tags, ideas)).map((s) => s.name)).toEqual(['Austin single']);

    const favoriteOrIdea = { dimensions: {}, labels: ['favorite', 'idea'] };
    expect(scenarios.filter((s) => matchesFilters(s.tags, favoriteOrIdea)).map((s) => s.name))
      .toEqual(['SB single', 'Austin single']);
  });

  test('"(none)" matches scenarios without the dimension', () => {
    const noHousehold = { dimensions: { Household: [NO_VALUE] }, labels: [] };
    expect(scenarios.filter((s) => matchesFilters(s.tags, noHousehold)).map((s) => s.name)).toEqual(['Untagged', 'Lisbon']);
  });

  test('no filters match everything', () => {
    expect(scenarios.every((s) => matchesFilters(s.tags, emptyFilters()))).toBe(true);
    expect(filtersInUse(emptyFilters())).toBe(false);
    expect(filtersInUse({ dimensions: { Location: [] }, labels: [] })).toBe(false);
    expect(filtersInUse({ dimensions: {}, labels: ['x'] })).toBe(true);
  });
});

describe('groupByDimensions', () => {
  test('groups by one dimension, with "(none)" last', () => {
    expect(groupByDimensions(scenarios, ['Household']).map((g) => [g.value, g.items.map((s) => s.name)])).toEqual([
      ['Married', ['Austin married']],
      ['Single', ['SB single', 'Austin single']],
      [NO_VALUE, ['Untagged', 'Lisbon']],
    ]);
  });

  test('groups by a second dimension within each group, in either order', () => {
    const byLocationThenHousehold = groupByDimensions(scenarios, ['Location', 'Household']);
    expect(byLocationThenHousehold[0]).toMatchObject({ value: 'Austin' });
    expect(byLocationThenHousehold[0].subgroups!.map((g) => [g.value, g.items.length])).toEqual([['Married', 1], ['Single', 1]]);

    const byHouseholdThenLocation = groupByDimensions(scenarios, ['Household', 'Location']);
    expect(byHouseholdThenLocation[1].subgroups!.map((g) => g.value)).toEqual(['Austin', 'Santa Barbara']);
  });

  test('nothing to group by gives no groups', () => {
    expect(groupByDimensions(scenarios, [])).toEqual([]);
  });
});

describe('withSharedSpelling', () => {
  test('spells each tag the way the first scenario using it does', () => {
    const scenarios = [
      { tags: tags({ Household: 'Married' }, ['favorite']) },
      {},
      { tags: tags({ household: 'married', Location: 'Austin' }, ['FAVORITE', 'idea']) },
      { tags: tags({ HOUSEHOLD: 'Single', location: 'austin' }) },
    ];
    expect(withSharedSpelling(scenarios)).toEqual([
      { tags: tags({ Household: 'Married' }, ['favorite']) },
      {},
      { tags: tags({ Household: 'Married', Location: 'Austin' }, ['favorite', 'idea']) },
      { tags: tags({ Household: 'Single', Location: 'Austin' }) },
    ]);
  });

  test('keeps one value when a scenario has the same dimension in two cases', () => {
    expect(withSharedSpelling([{ tags: tags({ Household: 'Married', household: 'Single' }) }]))
      .toEqual([{ tags: tags({ Household: 'Married' }) }]);
  });
});

describe('managing tags across scenarios', () => {
  const apply = (change: TagChange) => scenarios.map((s) => (s.tags ? applyTagChange(s.tags, change) : undefined));

  test('counts the scenarios with each dimension, value and label', () => {
    expect(tagCounts(scenarios)).toEqual({
      dimensions: [
        { name: 'Household', count: 3, values: [{ value: 'Married', count: 1 }, { value: 'Single', count: 2 }] },
        { name: 'Location', count: 4, values: [{ value: 'Austin', count: 2 }, { value: 'Lisbon', count: 1 }, { value: 'Santa Barbara', count: 1 }] },
      ],
      labels: [{ label: 'favorite', count: 1 }, { label: 'idea', count: 1 }],
    });
  });

  test('renames a value where it is used, keeping the dimension in place', () => {
    const [sb, married] = apply({ kind: 'renameValue', dimension: 'Location', from: 'Santa Barbara', to: 'SB' });
    expect(Object.entries(sb!.dimensions)).toEqual([['Household', 'Single'], ['Location', 'SB']]);
    // A scenario without the tag comes back as the same object.
    expect(married).toBe(scenarios[1].tags);
  });

  test('a merge gives the spelling the user typed to the tag it merges into', () => {
    const austin = tags({ Location: 'Austin' }, ['Favorite']);
    expect(applyTagChange(austin, { kind: 'renameValue', dimension: 'Location', from: 'Santa Barbara', to: 'austin' }))
      .toEqual(tags({ Location: 'austin' }, ['Favorite']));
    expect(applyTagChange(austin, { kind: 'renameLabel', from: 'idea', to: 'favorite' }).labels).toEqual(['favorite']);
    expect(applyTagChange(tags({ location: 'Austin' }), { kind: 'renameDimension', from: 'Loc', to: 'Location' }))
      .toEqual(tags({ Location: 'Austin' }));
    // Nothing to change: the same object.
    expect(applyTagChange(austin, { kind: 'renameValue', dimension: 'Location', from: 'SB', to: 'Austin' })).toBe(austin);
  });

  test('a value renamed to one already used merges them', () => {
    const change: TagChange = { kind: 'renameValue', dimension: 'Location', from: 'Santa Barbara', to: 'austin' };
    expect(tagMergeTarget(scenarios, change)).toEqual({ text: 'Location: Austin', count: 2 });
    expect(tagMergeTarget(scenarios, { ...change, to: 'santa barbara' })).toBeNull();
    expect(tagMergeTarget(scenarios, { ...change, to: 'Goleta' })).toBeNull();
  });

  test('renames and merges labels without doubling one', () => {
    const both = tags({}, ['idea', 'favorite']);
    expect(applyTagChange(both, { kind: 'renameLabel', from: 'idea', to: 'Favorite' }).labels).toEqual(['Favorite']);
    expect(applyTagChange(both, { kind: 'renameLabel', from: 'idea', to: 'maybe' }).labels).toEqual(['maybe', 'favorite']);
  });

  test('renames a dimension in place, and a case-only rename changes the spelling', () => {
    const [sb] = apply({ kind: 'renameDimension', from: 'Location', to: 'City' });
    expect(Object.entries(sb!.dimensions)).toEqual([['Household', 'Single'], ['City', 'Santa Barbara']]);
    const [lower] = apply({ kind: 'renameDimension', from: 'Location', to: 'location' });
    expect(Object.keys(lower!.dimensions)).toEqual(['Household', 'location']);
  });

  test('refuses a dimension merge when a scenario has a value for both, and names it', () => {
    const merge: TagChange = { kind: 'renameDimension', from: 'Location', to: 'household' };
    expect(tagChangeProblem(scenarios, merge)).toBe(
      'Can\'t merge "Location" into "household": these scenarios have a value for both: "SB single", "Austin married", "Austin single". Remove one of the values from them first.'
    );
    const loc = [
      { name: 'A', tags: tags({ Loc: 'SB' }) },
      { name: 'B', tags: tags({ Location: 'Austin' }) },
      { name: 'C', tags: tags({ Loc: 'Goleta', Location: 'Goleta' }) },
    ];
    expect(tagChangeProblem(loc, { kind: 'renameDimension', from: 'Loc', to: 'Location' })).toBe(
      'Can\'t merge "Loc" into "Location": this scenario has a value for both: "C". Remove one of the values from it first.'
    );
    expect(tagChangeProblem(loc.slice(0, 2), { kind: 'renameDimension', from: 'Loc', to: 'Location' })).toBeNull();
    expect(tagMergeTarget(loc, { kind: 'renameDimension', from: 'Loc', to: 'location' })).toEqual({ text: 'Location', count: 2 });
    expect(applyTagChange(loc[0].tags, { kind: 'renameDimension', from: 'Loc', to: 'Location' })).toEqual(tags({ Location: 'SB' }));
  });

  test('refuses an empty name, a colon in a name, and "(none)" as a value', () => {
    expect(tagChangeProblem(scenarios, { kind: 'renameLabel', from: 'idea', to: '  ' })).toBe('Type a new name.');
    expect(tagChangeProblem(scenarios, { kind: 'renameLabel', from: 'idea', to: 'a: b' })).toBe("A name can't have a colon.");
    expect(tagChangeProblem(scenarios, { kind: 'renameDimension', from: 'Location', to: 'Where: city' })).toBe("A name can't have a colon.");
    expect(tagChangeProblem(scenarios, { kind: 'renameValue', dimension: 'Location', from: 'Austin', to: NO_VALUE })).toBe('"(none)" can\'t be a value.');
    expect(tagChangeProblem(scenarios, { kind: 'renameValue', dimension: 'Location', from: 'Austin', to: 'Austin: TX' })).toBeNull();
    expect(tagChangeProblem(scenarios, { kind: 'removeDimension', dimension: 'Location' })).toBeNull();
  });

  test('removes a value, a label or a dimension', () => {
    expect(apply({ kind: 'removeValue', dimension: 'Location', value: 'Austin' }).map((t) => t?.dimensions)).toEqual([
      { Household: 'Single', Location: 'Santa Barbara' }, { Household: 'Married' }, { Household: 'Single' }, undefined, { Location: 'Lisbon' },
    ]);
    expect(apply({ kind: 'removeLabel', label: 'Favorite' })[0]!.labels).toEqual([]);
    expect(apply({ kind: 'removeDimension', dimension: 'Household' }).map((t) => t && Object.keys(t.dimensions))).toEqual([
      ['Location'], ['Location'], ['Location'], undefined, ['Location'],
    ]);
  });

  test('describes what changed', () => {
    expect(describeTagChange({ kind: 'renameValue', dimension: 'Location', from: 'SB', to: 'Santa Barbara' }, 1, false))
      .toBe('Renamed "Location: SB" to "Location: Santa Barbara" on 1 scenario.');
    expect(describeTagChange({ kind: 'renameLabel', from: 'idea', to: 'favorite' }, 2, true))
      .toBe('Merged "idea" into "favorite" on 2 scenarios.');
    expect(describeTagChange({ kind: 'removeDimension', dimension: 'Location' }, 3, false))
      .toBe('Removed "Location" from 3 scenarios.');
  });
});

describe('filters and choices after a tag change', () => {
  const filters = { dimensions: { Location: ['SB', 'Austin', NO_VALUE], Household: ['Single'] }, labels: ['idea', 'favorite'] };

  test('a renamed or merged value stays picked', () => {
    expect(filtersAfter(filters, { kind: 'renameValue', dimension: 'Location', from: 'SB', to: 'Santa Barbara' }).dimensions.Location)
      .toEqual(['Santa Barbara', 'Austin', NO_VALUE]);
    expect(filtersAfter(filters, { kind: 'renameValue', dimension: 'Location', from: 'SB', to: 'austin' }).dimensions.Location)
      .toEqual(['austin', NO_VALUE]);
  });

  test('a renamed dimension keeps its picked values, and a merged one joins them', () => {
    expect(filtersAfter(filters, { kind: 'renameDimension', from: 'Location', to: 'City' }).dimensions)
      .toEqual({ City: ['SB', 'Austin', NO_VALUE], Household: ['Single'] });
    expect(filtersAfter({ dimensions: { Loc: ['SB'], Location: ['Austin'] }, labels: [] }, { kind: 'renameDimension', from: 'Loc', to: 'Location' }).dimensions)
      .toEqual({ Location: ['SB', 'Austin'] });
  });

  test('removed tags are no longer picked, and labels follow too', () => {
    expect(filtersAfter(filters, { kind: 'removeDimension', dimension: 'Location' }).dimensions).toEqual({ Household: ['Single'] });
    expect(filtersAfter(filters, { kind: 'removeValue', dimension: 'Location', value: 'SB' }).dimensions.Location).toEqual(['Austin', NO_VALUE]);
    expect(filtersAfter(filters, { kind: 'renameLabel', from: 'idea', to: 'Favorite' }).labels).toEqual(['Favorite']);
    expect(filtersAfter(filters, { kind: 'removeLabel', label: 'idea' }).labels).toEqual(['favorite']);
  });

  test('a picked dimension follows its rename', () => {
    expect(dimensionAfter('Location', { kind: 'renameDimension', from: 'Location', to: 'City' })).toBe('City');
    expect(dimensionAfter('Household', { kind: 'renameDimension', from: 'Location', to: 'City' })).toBe('Household');
    expect(dimensionAfter('location', { kind: 'renameDimension', from: 'Loc', to: 'Location' })).toBe('Location');
  });
});

describe('dimension names that every object has', () => {
  test('are refused as dimension names when renamed, typed or stored', () => {
    ['constructor', 'toString', '__proto__', ' hasOwnProperty '].forEach((name) => {
      expect(tagChangeProblem(scenarios, { kind: 'renameDimension', from: 'Location', to: name })).toBe(`"${name.trim()}" can't be a name.`);
      expect(parseTag(`${name}: x`, vocabulary)).toBeNull();
      expect(suggestTags(`${name}: x`, vocabulary, emptyTags())).toEqual([]);
    });
    expect(cleanTags(JSON.parse('{"dimensions":{"__proto__":"x","constructor":"y","Household":"Single"},"labels":[]}')))
      .toEqual(tags({ Household: 'Single' }));
    // As a value or a label they're only text.
    expect(parseTag('Location: constructor', vocabulary)).toEqual({ kind: 'dimension', dimension: 'Location', value: 'constructor' });
    expect(parseTag('toString', vocabulary)).toEqual({ kind: 'label', label: 'toString' });
    expect(valueOf(tags({}), 'constructor')).toBe(NO_VALUE);
  });
});
