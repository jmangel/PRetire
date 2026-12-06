import { Form } from 'react-bootstrap';
import { formatPlannedDate } from '../formatDate';
import { Milestone, milestoneDate } from '../calculators/Settings';

/*
 * One picker for every date field that can point to a milestone instead of
 * a date: income ends and life event dates. Retirement, which in "when
 * ready" plans has no fixed date, and the named milestones from the Basic
 * Settings tab.
 */

/**
 * - 'retirement': when the plan retires.
 * - 'date': a date the user picks.
 * - 'never': no date (income that doesn't end).
 * - 'milestone': a named milestone's date.
 */
export type MilestoneDateKind = 'retirement' | 'date' | 'never' | 'milestone';

export type MilestoneDate = {
  kind: MilestoneDateKind;
  /** The picked date, or with 'retirement', the "or on a date if sooner" date. */
  date: string;
  /** With 'retirement', whether the "or on a date if sooner" box is checked. */
  sooner?: boolean;
  /** With 'milestone', which one. */
  id?: string;
};

const OPTION_LABELS: Record<PickerKind, string> = {
  retirement: 'Retirement',
  date: 'Pick a date…',
  never: "Doesn't end",
};

/** The kinds a picker lists itself. Named milestones come from its milestones. */
export type PickerKind = Exclude<MilestoneDateKind, 'milestone'>;

// A named milestone's option value: the select can't hold the id elsewhere.
const MILESTONE_PREFIX = 'milestone:';

const formatDate = (date: string) => {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? date : formatPlannedDate(parsed);
};

/** A milestone as the pickers list it: its name, and its date if it has one. */
export const milestoneLabel = ({ name, date }: Milestone) => {
  const shown = name.trim() || 'Unnamed milestone';
  // Without a date, a row on it gets no date: say so.
  return `${shown} (${date ? formatDate(date) : 'no date yet'})`;
};

type Props = {
  /** Unique per row, for the labels. */
  id: string;
  label: string;
  /**
   * Field names. The kind and the date are submitted on every row, so rows
   * zip by position. The sooner box, like the other per-row switches,
   * submits its row index when checked.
   */
  names: { kind: string; date: string; sooner?: string };
  /** The row's index, submitted by the sooner box. */
  index: number;
  /** The options, in order. Named milestones come right after Retirement. */
  kinds: PickerKind[];
  /** The named milestones. */
  milestones?: Milestone[];
  value: MilestoneDate;
  onChange: (value: MilestoneDate) => void;
};

const MilestoneDatePicker = ({ id, label, names, index, kinds, milestones = [], value, onChange }: Props) => {
  const setDate = (date: string) => onChange({ ...value, date });

  let dateField;
  if (value.kind === 'milestone') {
    // The simulation doesn't know about milestones: a row on one submits its
    // date, as a date.
    dateField = (
      <>
        <input type="hidden" name={names.kind} value="date" />
        <input type="hidden" name={names.date} value={milestoneDate(milestones, value.id ?? '')} />
      </>
    );
  } else if (value.kind === 'date') {
    dateField = (
      <Form.Control
        type="date"
        className="mt-1"
        name={names.date}
        aria-label={`${label}: date`}
        value={value.date}
        onChange={(event) => setDate(event.target.value)}
      />
    );
  } else if (value.kind === 'retirement' && names.sooner) {
    // The date can't be edited until the box is checked. It's read-only, not
    // disabled: disabled fields are left out of the form data, which would
    // shift every later row's date.
    dateField = (
      <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
        <Form.Check
          type="checkbox"
          id={`${id}_sooner`}
          name={names.sooner}
          value={String(index)}
          aria-label="Or on a date if sooner"
          label="or on"
          checked={Boolean(value.sooner)}
          onChange={(event) => onChange({ ...value, sooner: event.target.checked })}
        />
        <Form.Control
          type="date"
          size="sm"
          style={{ width: 'auto' }}
          name={names.date}
          aria-label={`${label}: earlier date`}
          value={value.date}
          readOnly={!value.sooner}
          className={value.sooner ? undefined : 'bg-body-secondary'}
          onChange={(event) => setDate(event.target.value)}
        />
        <span>if sooner</span>
      </div>
    );
  } else {
    // Still submitted, so every row has a date.
    dateField = <input type="hidden" name={names.date} value={value.date} />;
  }

  return (
    <Form.Group>
      <Form.Label htmlFor={`${id}_kind`}>{label}</Form.Label>
      <Form.Select
        id={`${id}_kind`}
        name={value.kind === 'milestone' ? undefined : names.kind}
        value={value.kind === 'milestone' ? `${MILESTONE_PREFIX}${value.id}` : value.kind}
        onChange={(event) => {
          const selected = event.target.value;
          if (selected.startsWith(MILESTONE_PREFIX)) {
            onChange({ ...value, kind: 'milestone', id: selected.slice(MILESTONE_PREFIX.length) });
          } else {
            onChange({ ...value, kind: selected as MilestoneDateKind, id: undefined });
          }
        }}
      >
        {kinds.flatMap((kind) => [
          <option key={kind} value={kind}>
            {/* A picked date shows as itself, not as the option's name. */}
            {kind === 'date' && value.date ? formatDate(value.date) : OPTION_LABELS[kind]}
          </option>,
          ...(kind === 'retirement'
            ? milestones.map((milestone) => (
                <option key={milestone.id} value={`${MILESTONE_PREFIX}${milestone.id}`}>
                  {milestoneLabel(milestone)}
                </option>
              ))
            : []),
        ])}
      </Form.Select>
      {dateField}
    </Form.Group>
  );
};

export default MilestoneDatePicker;
