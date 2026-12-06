import { Form } from 'react-bootstrap';
import { formatPlannedDate } from './ReadyLineSummary';

/*
 * One picker for every date field that can point to a milestone instead of
 * a date: income ends and life event dates. The only milestone so far is
 * Retirement, which in "when ready" plans has no fixed date.
 */

/**
 * - 'retirement': when the plan retires.
 * - 'date': a date the user picks.
 * - 'never': no date (income that doesn't end).
 */
export type MilestoneDateKind = 'retirement' | 'date' | 'never';

export type MilestoneDate = {
  kind: MilestoneDateKind;
  /** The picked date, or with 'retirement', the "or on a date if sooner" date. */
  date: string;
  /** With 'retirement', whether the "or on a date if sooner" box is checked. */
  sooner?: boolean;
};

const OPTION_LABELS: Record<MilestoneDateKind, string> = {
  retirement: 'Retirement',
  date: 'Pick a date…',
  never: "Doesn't end",
};

const formatDate = (date: string) => {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? date : formatPlannedDate(parsed);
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
  /** The options, in order. */
  kinds: MilestoneDateKind[];
  value: MilestoneDate;
  onChange: (value: MilestoneDate) => void;
};

const MilestoneDatePicker = ({ id, label, names, index, kinds, value, onChange }: Props) => {
  const setDate = (date: string) => onChange({ ...value, date });

  let dateField;
  if (value.kind === 'date') {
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
        name={names.kind}
        value={value.kind}
        onChange={(event) => onChange({ ...value, kind: event.target.value as MilestoneDateKind })}
      >
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {/* A picked date shows as itself, not as the option's name. */}
            {kind === 'date' && value.date ? formatDate(value.date) : OPTION_LABELS[kind]}
          </option>
        ))}
      </Form.Select>
      {dateField}
    </Form.Group>
  );
};

export default MilestoneDatePicker;
