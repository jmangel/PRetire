import { useEffect, useState } from 'react';
import { Badge, Button, Form } from 'react-bootstrap';
import { NO_VALUE, ScenarioTags, TagChange, TagFilters, TagVocabulary, addTag, dimensionAfter, emptyTags, spellingIn, valueOf } from '../scenarioTags';
import { wholePercent } from '../resultSummary';

/** A scenario as the grid shows it. */
export type GridScenario = {
  id: string;
  name: string;
  tags?: ScenarioTags;
  /** Its last run's results, if it has any. */
  result?: {
    /** e.g. "89% · 2040". */
    short: string;
    successRate: number;
    /** Why the results are out of date, if they are. */
    outOfDate?: { label: string; hint: string };
  };
};

// Shading by success rate, light to dark, as whole percentages.
const SHADES = [
  { from: 0, label: 'under 78%', background: '#e7f0fe', color: '#0a2a5c', dark: false },
  { from: 78, label: '78–83%', background: '#c5dafc', color: '#0a2a5c', dark: false },
  { from: 84, label: '84–89%', background: '#8fb8f8', color: '#0a2a5c', dark: false },
  { from: 90, label: '90–94%', background: '#3d7fe6', color: '#ffffff', dark: true },
  { from: 95, label: '95%+', background: '#0b4fc4', color: '#ffffff', dark: true },
];
const shadeFor = (rate: number) => {
  const percent = wholePercent(rate);
  return [...SHADES].reverse().find((shade) => percent >= shade.from)!;
};

/** Where a new scenario starts: a copy of a neighbor (fromId), or the form as it is. */
export type CreateStart = { fromId?: string; tags: ScenarioTags; name: string; note: string };

/** A scenario one tag away from an empty cell: in its row or its column. */
type Neighbor = { scenario: GridScenario; dimension: string; from: string; to: string };

/**
 * Saved scenarios compared at a glance: one dimension down the side, another
 * across the top. The library's filters pin the rest. Each cell shows the
 * results stored with its scenarios, so nothing runs until asked: a scenario
 * without current results offers Run, which loads and runs it.
 */
const CompareGrid = ({ scenarios, vocabulary, filters, lastTagChange, onLoad, onCreate }: {
  /** The scenarios the library's filters let through. */
  scenarios: GridScenario[];
  vocabulary: TagVocabulary;
  filters: TagFilters;
  /** The last tag change from Manage tags, so the picked dimensions follow a rename. */
  lastTagChange?: { change: TagChange } | null;
  /** Loads a scenario into the form and runs it. */
  onLoad: (id: string) => void;
  /** Starts a new scenario for an empty cell. */
  onCreate: (start: CreateStart) => void;
}) => {
  const names = vocabulary.dimensions.map((d) => d.name);
  // What the user picked; undefined until they do. Columns can be '' for none.
  const [chosen, setChosen] = useState<{ rows?: string; columns?: string; split?: string }>({});
  // A picked dimension spelled another way (case aside), as another tab's
  // rename can leave it, takes the spelling the tags have now.
  const spelled = (name?: string) => (name ? spellingIn(names, name) ?? name : name);
  const picked = { rows: spelled(chosen.rows), columns: spelled(chosen.columns), split: spelled(chosen.split) };
  // The cell whose list of scenarios is open, by its place in the grid.
  const [openCell, setOpenCell] = useState<string | null>(null);
  // The empty cell a new scenario is being created for.
  const [creating, setCreating] = useState<{ row: string; column: string; split?: string } | null>(null);
  // A renamed dimension stays picked under its new name. An open cell or a
  // new scenario's cell may name the old tags, so they close.
  useEffect(() => {
    if (!lastTagChange) return;
    const { change } = lastTagChange;
    const after = (name?: string) => (name ? dimensionAfter(name, change) : name);
    setChosen((current) => ({ rows: after(current.rows), columns: after(current.columns), split: after(current.split) }));
    setOpenCell(null);
    setCreating(null);
  }, [lastTagChange]);
  // Until picked, and when a picked dimension goes away, use the first ones.
  const rows = picked.rows !== undefined && names.includes(picked.rows) ? picked.rows : names[0] ?? '';
  const columnChoices = names.filter((name) => name !== rows);
  const columns =
    picked.columns === '' ? '' : picked.columns !== undefined && columnChoices.includes(picked.columns) ? picked.columns : columnChoices[0] ?? '';
  // Split by: one grid per value of a third dimension. Off until picked.
  const splitChoices = names.filter((name) => name !== rows && name !== columns);
  const split = picked.split && splitChoices.includes(picked.split) ? picked.split : '';
  // Keeps the split unless the new rows or columns take its dimension.
  const pick = (next: { rows: string; columns: string }) => {
    setCreating(null);
    setChosen({ ...next, split: picked.split === next.rows || picked.split === next.columns ? undefined : picked.split });
  };

  if (!rows) {
    if (creating) setCreating(null);
    return (
      <div className="text-muted">
        Tag scenarios with a dimension, like "Household: Married", to compare them here.
      </div>
    );
  }

  // A dimension's values in tag order, narrowed to the ones its filter picks,
  // with "(none)" last when a scenario shown has no value for it.
  const axis = (dimension: string) => {
    const pickedValues = filters.dimensions[dimension] ?? [];
    const values = (vocabulary.dimensions.find((d) => d.name === dimension)?.values ?? []).filter(
      (value) => pickedValues.length === 0 || pickedValues.includes(value)
    );
    return scenarios.some((s) => valueOf(s.tags, dimension) === NO_VALUE) ? [...values, NO_VALUE] : values;
  };
  const rowValues = axis(rows);
  const columnValues = columns ? axis(columns) : [''];
  const splitValues = split ? axis(split) : [''];
  const inCell = (s: GridScenario, rowValue: string, columnValue: string, splitValue: string) =>
    valueOf(s.tags, rows) === rowValue &&
    (!columns || valueOf(s.tags, columns) === columnValue) &&
    (!split || valueOf(s.tags, split) === splitValue);
  // A filter or a new save can hide or fill the cell being created for; then close the picker.
  const createFor =
    creating &&
    rowValues.includes(creating.row) &&
    columnValues.includes(creating.column) &&
    splitValues.includes(creating.split ?? '') &&
    !scenarios.some((s) => inCell(s, creating.row, creating.column, creating.split ?? ''))
      ? creating
      : null;
  // Forget it too, so it does not come back when the cell shows again.
  if (creating && !createFor) setCreating(null);

  const cell = (rowValue: string, columnValue: string, splitValue: string) => {
    const place =
      (columns ? `${rows} ${rowValue}, ${columns} ${columnValue}` : `${rows} ${rowValue}`) +
      (split ? `, ${split} ${splitValue}` : '');
    const members = scenarios.filter((s) => inCell(s, rowValue, columnValue, splitValue));
    if (members.length === 0) {
      // A "(none)" cell has no tag to give a new scenario.
      const canCreate = rowValue !== NO_VALUE && columnValue !== NO_VALUE;
      const isCreating =
        createFor?.row === rowValue && createFor?.column === columnValue && (createFor?.split ?? '') === splitValue;
      return (
        <td
          key={columnValue}
          aria-label={place}
          className="text-center text-muted rounded"
          style={{ border: `1px ${isCreating ? 'solid #0d6efd' : 'dashed #adb5bd'}` }}
        >
          —
          {canCreate && (
            <div>
              <Button
                size="sm"
                variant="link"
                className="p-0"
                aria-label={`Create ${place}`}
                onClick={() => setCreating(isCreating ? null : { row: rowValue, column: columnValue, split: splitValue })}
              >
                + Create
              </Button>
            </div>
          )}
        </td>
      );
    }
    const withResults = members
      .filter((s) => s.result)
      .sort((a, b) => b.result!.successRate - a.result!.successRate);
    const best = withResults[0];
    const anyOutOfDate = members.some((s) => s.result?.outOfDate);
    const notRun = members.length - withResults.length;
    const shade = best ? shadeFor(best.result!.successRate) : undefined;
    const needsRun = (s: GridScenario) => !s.result || !!s.result.outOfDate;

    let main: string;
    let detail: string | undefined;
    if (members.length === 1) {
      main = best ? best.result!.short : 'Not run';
    } else if (best) {
      const low = wholePercent(withResults[withResults.length - 1].result!.successRate);
      const high = wholePercent(best.result!.successRate);
      main = `best ${best.result!.short}`;
      detail = [
        `${members.length} scenarios`,
        low !== high ? `${low}–${high}%` : undefined,
        notRun > 0 ? `${notRun} not run` : undefined,
      ].filter(Boolean).join(' · ');
    } else {
      main = 'Not run';
      detail = `${members.length} scenarios`;
    }

    const single = members.length === 1 ? members[0] : undefined;
    const outOfDate = single?.result?.outOfDate;
    return (
      <td
        key={columnValue}
        aria-label={place}
        className="text-center rounded p-2"
        style={shade ? { background: shade.background, color: shade.color } : { background: '#f8f9fa', border: '1px solid #dee2e6' }}
        title={members.map((s) => `${s.name}: ${s.result ? s.result.short : 'not run'}${s.result?.outOfDate ? ` (${s.result.outOfDate.label})` : ''}`).join('\n')}
      >
        <div className="fw-semibold" style={single && !single.result ? { fontWeight: 400 } : undefined}>{main}</div>
        {detail && <div className="small">{detail}</div>}
        {single && <div className="small text-truncate" style={{ maxWidth: '14rem', margin: '0 auto' }}>{single.name}</div>}
        {anyOutOfDate && (
          <Badge bg="warning" text="dark" className="fw-normal mt-1" title={outOfDate?.hint ?? 'Some of these results are out of date. Run them again.'}>
            {outOfDate ? outOfDate.label : 'some out of date'}
          </Badge>
        )}
        <div className="mt-1">
          {single ? (
            <Button
              size="sm"
              variant={needsRun(single) ? (shade?.dark ? 'light' : 'primary') : shade?.dark ? 'outline-light' : 'outline-primary'}
              onClick={() => onLoad(single.id)}
              aria-label={`${needsRun(single) ? 'Run' : 'Load'} ${single.name}`}
            >
              {needsRun(single) ? 'Run' : 'Load'}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant={shade?.dark ? 'light' : 'outline-primary'}
                aria-expanded={openCell === place}
                aria-label={`Scenarios in ${place}`}
                onClick={() => setOpenCell(openCell === place ? null : place)}
              >
                {openCell === place ? 'Hide' : 'Scenarios'}
              </Button>
              {/* A list in the cell rather than a popup, which the grid's scrolling box would clip. */}
              {openCell === place && (
                <div className="d-flex flex-column gap-1 mt-2 text-start">
                  {members.map((s) => (
                    <div key={s.id} className="d-flex flex-wrap align-items-center gap-2 bg-white text-body rounded px-2 py-1 small">
                      <span className="flex-grow-1">
                        {s.name}
                        <span className="text-muted ms-1">
                          {s.result ? s.result.short : 'not run'}
                          {s.result?.outOfDate ? ` · ${s.result.outOfDate.label}` : ''}
                        </span>
                      </span>
                      <Button
                        size="sm"
                        variant={needsRun(s) ? 'primary' : 'outline-primary'}
                        className="py-0"
                        onClick={() => onLoad(s.id)}
                        aria-label={`${needsRun(s) ? 'Run' : 'Load'} ${s.name}`}
                      >
                        {needsRun(s) ? 'Run' : 'Load'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </td>
    );
  };

  const grid = (splitValue: string) => (
    <div style={{ overflowX: 'auto' }}>
      <table className="w-100" style={{ borderCollapse: 'separate', borderSpacing: '4px', minWidth: columns ? `${8 + columnValues.length * 9}rem` : undefined }} aria-label={split ? `Compare grid, ${split} ${splitValue}` : 'Compare grid'}>
        <thead>
          <tr>
            <th className="small text-muted fw-normal">{rows}{columns ? ` ↓ / ${columns} →` : ''}</th>
            {columnValues.map((value) => (
              <th key={value} scope="col" className="text-center small">{columns ? value : 'Results'}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowValues.map((rowValue) => (
            <tr key={rowValue}>
              <th scope="row" className="small">{rowValue}</th>
              {columnValues.map((columnValue) => cell(rowValue, columnValue, splitValue))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <Form.Label htmlFor="compare_rows" className="small text-muted mb-0">Rows</Form.Label>
        <Form.Select
          id="compare_rows"
          size="sm"
          style={{ width: 'auto' }}
          value={rows}
          // Picking the columns' dimension for rows swaps the two.
          onChange={(event) => pick({ rows: event.target.value, columns: event.target.value === columns ? rows : columns })}
        >
          {names.map((name) => <option key={name}>{name}</option>)}
        </Form.Select>
        <Form.Label htmlFor="compare_columns" className="small text-muted mb-0">Columns</Form.Label>
        <Form.Select
          id="compare_columns"
          size="sm"
          style={{ width: 'auto' }}
          value={columns}
          onChange={(event) => pick({ rows, columns: event.target.value })}
        >
          <option value="">Nothing</option>
          {columnChoices.map((name) => <option key={name}>{name}</option>)}
        </Form.Select>
        <Button size="sm" variant="outline-secondary" disabled={!columns} onClick={() => pick({ rows: columns, columns: rows })}>
          Swap
        </Button>
        {splitChoices.length > 0 && (
          <>
            <Form.Label htmlFor="compare_split" className="small text-muted mb-0">Split by</Form.Label>
            <Form.Select
              id="compare_split"
              size="sm"
              style={{ width: 'auto' }}
              value={split}
              onChange={(event) => {
                setCreating(null);
                setChosen({ rows, columns, split: event.target.value || undefined });
              }}
            >
              <option value="">Nothing</option>
              {splitChoices.map((name) => <option key={name}>{name}</option>)}
            </Form.Select>
          </>
        )}
      </div>
      {split ? (
        // One grid per value, side by side, with the same rows and columns.
        <div className="d-flex flex-wrap gap-3">
          {splitValues.map((splitValue) => (
            <div key={splitValue} style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <div className="fw-semibold small">{split}: {splitValue}</div>
              {grid(splitValue)}
            </div>
          ))}
        </div>
      ) : (
        grid('')
      )}
      {createFor && (
        <CreatePicker
          rows={rows}
          columns={columns}
          row={createFor.row}
          column={createFor.column}
          split={split ? { dimension: split, value: createFor.split ?? '' } : undefined}
          // Neighbors come from the same split.
          scenarios={split ? scenarios.filter((s) => valueOf(s.tags, split) === createFor.split) : scenarios}
          filters={filters}
          onCreate={(start) => {
            setCreating(null);
            onCreate(start);
          }}
          onCancel={() => setCreating(null)}
        />
      )}
      <div className="d-flex flex-wrap align-items-center gap-3 small mt-2" aria-label="Shading">
        <span className="text-muted">Shaded by success rate:</span>
        {SHADES.map((shade) => (
          <span key={shade.label} className="d-inline-flex align-items-center gap-1">
            <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 3, background: shade.background, border: '1px solid #dee2e6' }} />
            {shade.label}
          </span>
        ))}
        <span className="text-muted">The best result in each cell sets its shade.</span>
      </div>
    </div>
  );
};

/**
 * Choose where a new scenario for an empty cell starts. A neighbor, one tag
 * away in the same row or column, is copied with that tag changed. With no
 * neighbor, it starts from the form as it is. Either way only the tags are
 * set: after saving, the user edits the settings to match.
 */
const CreatePicker = ({ rows, columns, row, column, split, scenarios, filters, onCreate, onCancel }: {
  rows: string;
  columns: string;
  row: string;
  column: string;
  /** The split the cell is in, if the grid is split. */
  split?: { dimension: string; value: string };
  scenarios: GridScenario[];
  filters: TagFilters;
  onCreate: (start: CreateStart) => void;
  onCancel: () => void;
}) => {
  const target =
    (columns ? `${rows}: ${row}, ${columns}: ${column}` : `${rows}: ${row}`) +
    (split ? `, ${split.dimension}: ${split.value}` : '');
  const neighbors: Neighbor[] = scenarios.flatMap((scenario) => {
    const inRow = valueOf(scenario.tags, rows);
    const inColumn = columns ? valueOf(scenario.tags, columns) : column;
    if (columns && inRow === row && inColumn !== column) {
      return [{ scenario, dimension: columns, from: inColumn, to: column }];
    }
    if (inColumn === column && inRow !== row) return [{ scenario, dimension: rows, from: inRow, to: row }];
    return [];
  });
  const change = (n: Neighbor) =>
    n.from === NO_VALUE ? `add ${n.dimension}: ${n.to}` : `change ${n.dimension}: ${n.from} → ${n.to}`;
  const afterSaving = 'Only the tags change: after saving, edit its settings to match and click Save.';
  const fromNeighbor = (n: Neighbor): CreateStart => ({
    fromId: n.scenario.id,
    tags: addTag(n.scenario.tags ?? emptyTags(), { kind: 'dimension', dimension: n.dimension, value: n.to }),
    name: `${n.scenario.name} (${n.to})`,
    note: `Copied from "${n.scenario.name}", with ${n.dimension}: ${n.to}. ${afterSaving}`,
  });
  const fromForm = (): CreateStart => {
    let tags = addTag(emptyTags(), { kind: 'dimension', dimension: rows, value: row });
    if (columns) tags = addTag(tags, { kind: 'dimension', dimension: columns, value: column });
    // The split's value, unless it is "(none)".
    if (split && split.value !== NO_VALUE) tags = addTag(tags, { kind: 'dimension', dimension: split.dimension, value: split.value });
    // A filter that pins a dimension to one value counts too.
    Object.entries(filters.dimensions).forEach(([dimension, values]) => {
      if (dimension !== rows && dimension !== columns && dimension !== split?.dimension && values.length === 1 && values[0] !== NO_VALUE) {
        tags = addTag(tags, { kind: 'dimension', dimension, value: values[0] });
      }
    });
    // So does a filter on one label: without it, the library would hide the new scenario.
    if (filters.labels.length === 1) tags = addTag(tags, { kind: 'label', label: filters.labels[0] });
    return {
      tags,
      name: columns ? `${row}, ${column}` : row,
      note: `Starts from the settings in the form now. ${afterSaving}`,
    };
  };

  return (
    <div className="border rounded p-2 mt-2 bg-white" aria-label={`Create ${target}`}>
      <div className="d-flex align-items-center gap-2">
        <span className="fw-semibold small">Create {target}</span>
        <Button size="sm" variant="link" className="ms-auto p-0" onClick={onCancel}>Cancel</Button>
      </div>
      {neighbors.length === 0 ? (
        <>
          <div className="small text-muted">No scenario in this row or column. Start from the form with these tags.</div>
          <Button size="sm" variant="primary" className="mt-1" onClick={() => onCreate(fromForm())}>
            Start from the form
          </Button>
        </>
      ) : (
        <>
          <div className="small text-muted">
            {neighbors.length === 1 ? 'One scenario is one tag away:' : `${neighbors.length} scenarios are one tag away. Pick which to start from:`}
          </div>
          {neighbors.map((n) => (
            <div key={n.scenario.id} className="d-flex flex-wrap align-items-center gap-2 border rounded px-2 py-1 mt-1 small">
              <span className="flex-grow-1">
                Start from "{n.scenario.name}" <span className="text-muted">({change(n)})</span>
              </span>
              <Button size="sm" variant="outline-primary" className="py-0" aria-label={`Start from ${n.scenario.name}`} onClick={() => onCreate(fromNeighbor(n))}>
                Use this
              </Button>
            </div>
          ))}
        </>
      )}
      <div className="small text-muted mt-1">Only the tags change. Edit the settings to match before saving again.</div>
    </div>
  );
};

export default CompareGrid;
