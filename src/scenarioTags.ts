// Tags on saved scenarios. A scenario can have one value per dimension
// ("Household: Married", "Location: Austin") and any number of plain labels
// ("favorite"). Dimensions are made up by the user: one exists as soon as a
// scenario uses it.

export type ScenarioTags = {
  /** One value per dimension, e.g. { Household: 'Married' }. */
  dimensions: Record<string, string>;
  /** Plain one-word-or-more tags, e.g. ['favorite']. */
  labels: string[];
};

/** Stands for "this scenario has no value for the dimension" in filters and groups. */
export const NO_VALUE = '(none)';

export const emptyTags = (): ScenarioTags => ({ dimensions: {}, labels: [] });

const sameText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
// "(none)" can't be a value: filters and groups would mix it up with having no value.
const isNoValue = (value: string) => sameText(value.trim(), NO_VALUE);
// Dimensions are keys of plain objects, which every object already has a
// few of ("constructor", "toString", "__proto__"). Lookups would find those
// instead, so they can't be dimension names. `has` is for lookups anyway.
const has = (record: Record<string, string>, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const isReservedName = (name: string) => name.trim() in Object.prototype;

/** Tags as stored, or undefined if `value` isn't a usable set of tags. */
export const cleanTags = (value: unknown): ScenarioTags | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const { dimensions, labels } = value as Partial<ScenarioTags>;
  const cleaned = emptyTags();
  if (dimensions && typeof dimensions === 'object') {
    Object.entries(dimensions).forEach(([dimension, tagValue]) => {
      if (typeof tagValue === 'string' && dimension.trim() && !isReservedName(dimension) && tagValue.trim() && !isNoValue(tagValue)) {
        cleaned.dimensions[dimension.trim()] = tagValue.trim();
      }
    });
  }
  if (Array.isArray(labels)) {
    labels.forEach((label) => {
      if (typeof label === 'string' && label.trim() && !cleaned.labels.some((l) => sameText(l, label.trim()))) {
        cleaned.labels.push(label.trim());
      }
    });
  }
  return cleaned;
};

/**
 * The same scenarios with each tag spelled the way an earlier scenario
 * already spells it, so "household: married" restored from another browser
 * joins "Household: Married" instead of showing as a second dimension. The
 * first spelling in the list wins. Filters and groups compare tags exactly,
 * so scenarios go through this wherever they're read or stored.
 */
export const withSharedSpelling = <T extends { tags?: ScenarioTags }>(scenarios: T[]): T[] => {
  const dimensions: Array<{ name: string; values: string[] }> = [];
  const labels: string[] = [];
  const spelling = (known: string[], text: string) => {
    const found = known.find((k) => sameText(k, text));
    if (found !== undefined) return found;
    known.push(text);
    return text;
  };
  return scenarios.map((scenario) => {
    if (!scenario.tags) return scenario;
    const tags = emptyTags();
    Object.entries(scenario.tags.dimensions).forEach(([name, value]) => {
      let dimension = dimensions.find((d) => sameText(d.name, name));
      if (!dimension) {
        dimension = { name, values: [] };
        dimensions.push(dimension);
      }
      if (!has(tags.dimensions, dimension.name)) {
        tags.dimensions[dimension.name] = spelling(dimension.values, value);
      }
    });
    scenario.tags.labels.forEach((label) => {
      const spelled = spelling(labels, label);
      if (!tags.labels.includes(spelled)) tags.labels.push(spelled);
    });
    return { ...scenario, tags };
  });
};

export const hasTags = (tags?: ScenarioTags) =>
  !!tags && (Object.keys(tags.dimensions).length > 0 || tags.labels.length > 0);

/** Every dimension and label in use, with each dimension's values, sorted by name. */
export type TagVocabulary = {
  dimensions: Array<{ name: string; values: string[] }>;
  labels: string[];
};

export const tagVocabulary = (scenarios: Array<{ tags?: ScenarioTags }>): TagVocabulary => {
  const dimensions: Array<{ name: string; values: string[] }> = [];
  const labels: string[] = [];
  scenarios.forEach(({ tags }) => {
    if (!tags) return;
    Object.entries(tags.dimensions).forEach(([name, value]) => {
      let dimension = dimensions.find((d) => sameText(d.name, name));
      if (!dimension) {
        dimension = { name, values: [] };
        dimensions.push(dimension);
      }
      if (!dimension.values.some((v) => sameText(v, value))) dimension.values.push(value);
    });
    tags.labels.forEach((label) => {
      if (!labels.some((l) => sameText(l, label))) labels.push(label);
    });
  });
  dimensions.sort((a, b) => byText(a.name, b.name));
  dimensions.forEach((d) => d.values.sort(byText));
  labels.sort(byText);
  return { dimensions, labels };
};

/** What the user typed, read as a tag. */
export type ParsedTag =
  | { kind: 'dimension'; dimension: string; value: string }
  | { kind: 'label'; label: string };

/**
 * Read "Dimension: value" as a dimension tag and anything without a colon as
 * a label. A dimension or value that's already in use is matched whatever its
 * case, and keeps the spelling it already has, so "household: married" joins
 * "Household: Married" rather than starting a new dimension.
 */
export const parseTag = (text: string, vocabulary: TagVocabulary): ParsedTag | null => {
  const colon = text.indexOf(':');
  if (colon === -1) {
    const label = text.trim();
    if (!label) return null;
    return { kind: 'label', label: vocabulary.labels.find((l) => sameText(l, label)) ?? label };
  }
  const dimensionText = text.slice(0, colon).trim();
  const valueText = text.slice(colon + 1).trim();
  if (!dimensionText || isReservedName(dimensionText) || !valueText || isNoValue(valueText)) return null;
  const known = vocabulary.dimensions.find((d) => sameText(d.name, dimensionText));
  return {
    kind: 'dimension',
    dimension: known?.name ?? dimensionText,
    value: known?.values.find((v) => sameText(v, valueText)) ?? valueText,
  };
};

/**
 * Add a tag. A dimension tag replaces that dimension's value in place, so its
 * chip doesn't move; a label already there isn't added twice.
 */
export const addTag = (tags: ScenarioTags, tag: ParsedTag): ScenarioTags => {
  if (tag.kind === 'dimension') {
    const entries = Object.entries(tags.dimensions);
    const at = entries.findIndex(([name]) => sameText(name, tag.dimension));
    if (at === -1) entries.push([tag.dimension, tag.value]);
    else entries[at] = [tag.dimension, tag.value];
    return { ...tags, dimensions: Object.fromEntries(entries) };
  }
  if (tags.labels.some((l) => sameText(l, tag.label))) return tags;
  return { ...tags, labels: [...tags.labels, tag.label] };
};

export const removeDimension = (tags: ScenarioTags, dimension: string): ScenarioTags => {
  const dimensions = { ...tags.dimensions };
  delete dimensions[dimension];
  return { ...tags, dimensions };
};

export const removeLabel = (tags: ScenarioTags, label: string): ScenarioTags => ({
  ...tags,
  labels: tags.labels.filter((l) => l !== label),
});

/** The value a scenario has for a dimension, or NO_VALUE. */
export const valueOf = (tags: ScenarioTags | undefined, dimension: string) =>
  (tags && has(tags.dimensions, dimension) ? tags.dimensions[dimension] : NO_VALUE);

/** Whether two scenarios have the same dimension tags. Labels don't count. */
export const sameDimensionTags = (a: ScenarioTags | undefined, b: ScenarioTags | undefined) => {
  const aEntries = Object.entries(a?.dimensions ?? {});
  const bDimensions = b?.dimensions ?? {};
  return (
    aEntries.length === Object.keys(bDimensions).length &&
    aEntries.every(([name, value]) => bDimensions[name] !== undefined && sameText(bDimensions[name], value))
  );
};

/** A suggestion for the tag being typed. Picking it completes the text to `text`. */
export type TagSuggestion = {
  text: string;
  label: string;
  /** True when it would add a dimension, value or label that no scenario uses yet. */
  isNew: boolean;
  /** True when it only completes the dimension name, so the user still types a value. */
  completesDimension?: boolean;
};

/**
 * Suggestions for what's typed so far: existing dimensions to start with,
 * then existing values for the dimension before the colon, or existing
 * labels, with an entry to create a new one when nothing matches exactly.
 */
export const suggestTags = (
  input: string,
  vocabulary: TagVocabulary,
  tags: ScenarioTags
): TagSuggestion[] => {
  const startsWith = (text: string, prefix: string) =>
    text.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase());
  const used = (name: string) => Object.keys(tags.dimensions).some((d) => sameText(d, name));
  const colon = input.indexOf(':');

  if (colon !== -1) {
    const dimensionText = input.slice(0, colon).trim();
    const valueText = input.slice(colon + 1).trim();
    if (!dimensionText || isReservedName(dimensionText)) return [];
    const known = vocabulary.dimensions.find((d) => sameText(d.name, dimensionText));
    const dimension = known?.name ?? dimensionText;
    const current = Object.entries(tags.dimensions).find(([name]) => sameText(name, dimension))?.[1];
    const suggestions: TagSuggestion[] = (known?.values ?? [])
      .filter((value) => startsWith(value, valueText) && !(current && sameText(current, value)))
      .map((value) => ({ text: `${dimension}: ${value}`, label: `${dimension}: ${value}`, isNew: false }));
    const alreadySet = current !== undefined && sameText(current, valueText);
    const offered = suggestions.some((s) => sameText(s.text, `${dimension}: ${valueText}`));
    if (valueText && !alreadySet && !offered && !isNoValue(valueText)) {
      suggestions.push({ text: `${dimension}: ${valueText}`, label: `${dimension}: ${valueText}`, isNew: true });
    }
    return suggestions;
  }

  const typed = input.trim();
  const dimensionSuggestions: TagSuggestion[] = vocabulary.dimensions
    .filter((d) => !used(d.name) && startsWith(d.name, typed))
    .map((d) => ({ text: `${d.name}: `, label: `${d.name}: …`, isNew: false, completesDimension: true }));
  if (!typed) return dimensionSuggestions;
  const labelSuggestions: TagSuggestion[] = vocabulary.labels
    .filter((label) => startsWith(label, typed) && !tags.labels.some((l) => sameText(l, label)))
    .map((label) => ({ text: label, label, isNew: false }));
  const exact = vocabulary.labels.some((l) => sameText(l, typed));
  return [
    ...dimensionSuggestions,
    ...labelSuggestions,
    ...(exact ? [] : [{ text: typed, label: typed, isNew: true }]),
  ];
};

/** Which scenarios to show: for each dimension, any of its picked values; and any of the picked labels. */
export type TagFilters = {
  dimensions: Record<string, string[]>;
  labels: string[];
};

export const emptyFilters = (): TagFilters => ({ dimensions: {}, labels: [] });

export const filtersInUse = (filters: TagFilters) =>
  filters.labels.length > 0 || Object.values(filters.dimensions).some((values) => values.length > 0);

/**
 * Values picked within one dimension match any (OR); different dimensions
 * must all match (AND). NO_VALUE matches scenarios without that dimension.
 * The labels chip works the same way: any picked label matches.
 */
export const matchesFilters = (tags: ScenarioTags | undefined, filters: TagFilters) =>
  Object.entries(filters.dimensions).every(
    ([dimension, values]) => values.length === 0 || values.includes(valueOf(tags, dimension))
  ) && (filters.labels.length === 0 || filters.labels.some((label) => (tags?.labels ?? []).includes(label)));

/** Scenarios grouped by one dimension's values, then optionally by a second's within each group. */
export type ScenarioGroup<T> = { value: string; items: T[]; subgroups?: Array<ScenarioGroup<T>> };

export const groupByDimensions = <T extends { tags?: ScenarioTags }>(
  items: T[],
  dimensions: string[]
): Array<ScenarioGroup<T>> => {
  const [dimension, ...rest] = dimensions;
  if (!dimension) return [];
  const values = Array.from(new Set(items.map((item) => valueOf(item.tags, dimension))))
    // Scenarios without the dimension come last.
    .sort((a, b) => (a === NO_VALUE ? 1 : b === NO_VALUE ? -1 : byText(a, b)));
  return values.map((value) => {
    const groupItems = items.filter((item) => valueOf(item.tags, dimension) === value);
    return rest.length > 0
      ? { value, items: groupItems, subgroups: groupByDimensions(groupItems, rest) }
      : { value, items: groupItems };
  });
};

/*
 * Managing tags across all scenarios: rename or remove a dimension, a value
 * or a label everywhere it's used. Tags exist only on scenarios, so a tag no
 * scenario has is already gone.
 */

/** A change to one tag on every scenario that has it. */
export type TagChange =
  | { kind: 'renameValue'; dimension: string; from: string; to: string }
  | { kind: 'renameLabel'; from: string; to: string }
  | { kind: 'renameDimension'; from: string; to: string }
  | { kind: 'removeValue'; dimension: string; value: string }
  | { kind: 'removeLabel'; label: string }
  | { kind: 'removeDimension'; dimension: string };

/** What the user agreed to for a change: whether it merges, and how many scenarios have the tag. */
export type ConfirmedTagChange = { merge: boolean; count: number };

/** What a change did, or why it couldn't be made. */
export type TagChangeResult = { message: string } | { error: string };

/** How many scenarios have each dimension, value and label, in vocabulary order. */
export type TagCounts = {
  dimensions: Array<{ name: string; count: number; values: Array<{ value: string; count: number }> }>;
  labels: Array<{ label: string; count: number }>;
};

export const tagCounts = (scenarios: Array<{ tags?: ScenarioTags }>): TagCounts => {
  const vocabulary = tagVocabulary(scenarios);
  // Counted the same way a change finds the scenarios it changes.
  const count = (change: TagChange) => scenarios.filter(({ tags }) => hasTagOf(tags, change)).length;
  return {
    dimensions: vocabulary.dimensions.map(({ name, values }) => ({
      name,
      count: count({ kind: 'removeDimension', dimension: name }),
      values: values.map((value) => ({ value, count: count({ kind: 'removeValue', dimension: name, value }) })),
    })),
    labels: vocabulary.labels.map((label) => ({ label, count: count({ kind: 'removeLabel', label }) })),
  };
};

/** Whether a scenario has the tag the change is about. */
export const hasTagOf = (tags: ScenarioTags | undefined, change: TagChange): boolean => {
  if (!tags) return false;
  const valueIn = (dimension: string) => Object.entries(tags.dimensions).find(([name]) => sameText(name, dimension))?.[1];
  switch (change.kind) {
    case 'renameValue':
    case 'removeValue': {
      const value = valueIn(change.dimension);
      return value !== undefined && sameText(value, change.kind === 'renameValue' ? change.from : change.value);
    }
    case 'renameDimension': return valueIn(change.from) !== undefined;
    case 'removeDimension': return valueIn(change.dimension) !== undefined;
    case 'renameLabel': return tags.labels.some((l) => sameText(l, change.from));
    case 'removeLabel': return tags.labels.some((l) => sameText(l, change.label));
  }
};

/**
 * One scenario's tags after the change. A rename also gives the new
 * spelling to a tag it merges into ("SB" to "austin" makes "Austin"
 * "austin" too), so the merged tag keeps the spelling the user typed.
 * Unchanged tags come back as the same object.
 */
export const applyTagChange = (tags: ScenarioTags, change: TagChange): ScenarioTags => {
  const entries = Object.entries(tags.dimensions);
  const at = (dimension: string) => entries.findIndex(([name]) => sameText(name, dimension));
  const withEntries = () =>
    JSON.stringify(entries) === JSON.stringify(Object.entries(tags.dimensions))
      ? tags
      : { ...tags, dimensions: Object.fromEntries(entries) };
  switch (change.kind) {
    case 'renameValue':
    case 'removeValue': {
      const index = at(change.dimension);
      if (index === -1) return tags;
      const value = entries[index][1];
      if (change.kind === 'removeValue') {
        if (sameText(value, change.value)) entries.splice(index, 1);
      } else if (sameText(value, change.from) || sameText(value, change.to)) {
        entries[index] = [entries[index][0], change.to];
      }
      return withEntries();
    }
    case 'renameDimension':
    case 'removeDimension': {
      if (change.kind === 'removeDimension') {
        const index = at(change.dimension);
        if (index !== -1) entries.splice(index, 1);
        return withEntries();
      }
      const from = at(change.from);
      const to = at(change.to);
      // A merge into a dimension the scenario also has is refused before
      // this (see tagChangeProblem), so this keeps both as they are.
      if (from !== -1 && to !== -1 && from !== to) return tags;
      const index = from !== -1 ? from : to;
      if (index !== -1) entries[index] = [change.to, entries[index][1]];
      return withEntries();
    }
    case 'renameLabel':
    case 'removeLabel': {
      const labels: string[] = [];
      tags.labels.forEach((l) => {
        let next: string | null = l;
        if (change.kind === 'removeLabel') next = sameText(l, change.label) ? null : l;
        else if (sameText(l, change.from) || sameText(l, change.to)) next = change.to;
        if (next !== null && !labels.some((kept) => sameText(kept, next!))) labels.push(next);
      });
      return JSON.stringify(labels) === JSON.stringify(tags.labels) ? tags : { ...tags, labels };
    }
  }
};

/** The new name or value the change gives, trimmed, with the old one it replaces. */
const renameParts = (change: TagChange) =>
  change.kind === 'renameValue' || change.kind === 'renameLabel' || change.kind === 'renameDimension'
    ? { from: change.from, to: change.to.trim() }
    : null;

/** The same change with the new name or value trimmed. */
export const trimmedChange = (change: TagChange): TagChange =>
  'to' in change ? { ...change, to: change.to.trim() } : change;

/**
 * Why the change can't be made, or null. A dimension merge is refused when a
 * scenario has a value in both dimensions, and the message names those
 * scenarios, so the user fixes them first.
 */
export const tagChangeProblem = (
  scenarios: Array<{ name: string; tags?: ScenarioTags }>,
  change: TagChange
): string | null => {
  const rename = renameParts(change);
  if (!rename) return null;
  const { to } = rename;
  if (!to) return 'Type a new name.';
  if (change.kind === 'renameValue') {
    if (isNoValue(to)) return `"${NO_VALUE}" can't be a value.`;
    return null;
  }
  // A colon starts a value, so a dimension or label can't have one.
  if (to.includes(':')) return "A name can't have a colon.";
  if (change.kind === 'renameDimension' && isReservedName(to)) return `"${to}" can't be a name.`;
  if (change.kind !== 'renameDimension') return null;
  const both = scenarios.filter(({ tags }) => {
    if (!tags || sameText(change.from, to)) return false;
    const names = Object.keys(tags.dimensions);
    return names.some((n) => sameText(n, change.from)) && names.some((n) => sameText(n, to));
  });
  if (both.length === 0) return null;
  const names = both.map(({ name }) => `"${name}"`).join(', ');
  return `Can't merge "${change.from}" into "${to}": ${both.length === 1 ? 'this scenario has' : 'these scenarios have'} a value for both: ${names}. Remove one of the values from ${both.length === 1 ? 'it' : 'them'} first.`;
};

/**
 * If the rename joins the tag to one that other scenarios already have, the
 * existing spelling and how many scenarios have it. A rename that only
 * changes case isn't a merge.
 */
export const tagMergeTarget = (
  scenarios: Array<{ tags?: ScenarioTags }>,
  change: TagChange
): { text: string; count: number } | null => {
  const rename = renameParts(change);
  if (!rename || sameText(rename.from, rename.to)) return null;
  const counts = tagCounts(scenarios);
  if (change.kind === 'renameValue') {
    const dimension = counts.dimensions.find((d) => sameText(d.name, change.dimension));
    const found = dimension?.values.find((v) => sameText(v.value, rename.to));
    return found ? { text: `${dimension!.name}: ${found.value}`, count: found.count } : null;
  }
  if (change.kind === 'renameLabel') {
    const found = counts.labels.find((l) => sameText(l.label, rename.to));
    return found ? { text: found.label, count: found.count } : null;
  }
  const found = counts.dimensions.find((d) => sameText(d.name, rename.to));
  return found ? { text: found.name, count: found.count } : null;
};

/** The tag the change is about, as the user sees it. */
export const tagChangeSubject = (change: TagChange) => {
  switch (change.kind) {
    case 'renameValue': return `${change.dimension}: ${change.from}`;
    case 'removeValue': return `${change.dimension}: ${change.value}`;
    case 'renameLabel':
    case 'renameDimension': return change.from;
    case 'removeLabel': return change.label;
    case 'removeDimension': return change.dimension;
  }
};

export const scenarioCount = (count: number) => `${count} scenario${count === 1 ? '' : 's'}`;

/** What the change did, for the message after it. */
export const describeTagChange = (change: TagChange, count: number, merged: boolean) => {
  const subject = tagChangeSubject(change);
  switch (change.kind) {
    case 'renameValue':
    case 'renameLabel':
    case 'renameDimension': {
      const to = change.kind === 'renameValue' ? `${change.dimension}: ${change.to}` : change.to;
      return `${merged ? 'Merged' : 'Renamed'} "${subject}" ${merged ? 'into' : 'to'} "${to}" on ${scenarioCount(count)}.`;
    }
    default:
      return `Removed "${subject}" from ${scenarioCount(count)}.`;
  }
};


/**
 * The spelling `known` has for `text` (case aside), or undefined. Tags are
 * spelled one way across scenarios, but a filter picked before a merge can
 * hold the other spelling.
 */
export const spellingIn = (known: string[], text: string) => known.find((k) => sameText(k, text));

/** A dimension's name after the change: the new name if it was renamed, or the same name. */
export const dimensionAfter = (name: string, change: TagChange): string =>
  change.kind === 'renameDimension' && (sameText(name, change.from) || sameText(name, change.to)) ? change.to : name;

/** The same filters after the change, so a picked tag that was renamed stays picked. */
export const filtersAfter = (filters: TagFilters, change: TagChange): TagFilters => {
  const unique = (values: string[]) => values.filter((v, i) => values.findIndex((w) => sameText(w, v)) === i);
  const dimensions: Record<string, string[]> = {};
  Object.entries(filters.dimensions).forEach(([name, values]) => {
    if (change.kind === 'removeDimension' && sameText(name, change.dimension)) return;
    const renamedValue = (value: string) => {
      if (change.kind === 'renameValue' && sameText(name, change.dimension) && (sameText(value, change.from) || sameText(value, change.to))) return change.to;
      if (change.kind === 'removeValue' && sameText(name, change.dimension) && sameText(value, change.value)) return null;
      return value;
    };
    const key = dimensionAfter(name, change);
    const kept = values.map(renamedValue).filter((v): v is string => v !== null);
    dimensions[key] = unique([...(dimensions[key] ?? []), ...kept]);
  });
  const labels = unique(
    filters.labels
      .map((label) => {
        if (change.kind === 'renameLabel' && (sameText(label, change.from) || sameText(label, change.to))) return change.to;
        if (change.kind === 'removeLabel' && sameText(label, change.label)) return null;
        return label;
      })
      .filter((l): l is string => l !== null)
  );
  return { dimensions, labels };
};
