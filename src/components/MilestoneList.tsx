import { Button, Col, Form, Row } from 'react-bootstrap';
import { Milestone } from '../calculators/Settings';

type Props = {
  milestones: Milestone[];
  onChange: (milestones: Milestone[]) => void;
  /** Called before a milestone is removed, so rows on it can keep its date. */
  onRemove: (milestone: Milestone) => void;
};

/** An id no milestone in the list has: m1, m2, … */
export const newMilestoneId = (milestones: Milestone[]) => {
  const used = new Set(milestones.map((milestone) => milestone.id));
  let n = milestones.length + 1;
  while (used.has(`m${n}`)) n += 1;
  return `m${n}`;
};

/**
 * Named milestones, like "Alex retires" or "Kids start college". Income
 * ends and life event dates can pick one instead of a date, so editing a
 * milestone's date moves every row on it. The simulation doesn't read these
 * fields (each row submits its milestone's date); the chart marks them.
 */
const MilestoneList = ({ milestones, onChange, onRemove }: Props) => {
  const update = (index: number, changes: Partial<Milestone>) =>
    onChange(milestones.map((milestone, i) => (i === index ? { ...milestone, ...changes } : milestone)));

  return (
    <Form.Group>
      <Form.Label as="legend" className="fs-6 mb-1">Milestones</Form.Label>
      {milestones.map((milestone, index) => (
        // On a phone each milestone stacks, so more space between them.
        <Row key={milestone.id} className="align-items-center g-2 mb-3 mb-sm-1">
          <Col xs={12} sm={5}>
            <Form.Control
              name="milestones[][name]"
              aria-label={`Milestone ${index + 1} name`}
              placeholder="Kids start college"
              value={milestone.name}
              onChange={(event) => update(index, { name: event.target.value })}
            />
          </Col>
          <Col xs={8} sm={4}>
            <Form.Control
              type="date"
              name="milestones[][date]"
              aria-label={`Milestone ${index + 1} date`}
              value={milestone.date}
              onChange={(event) => update(index, { date: event.target.value })}
            />
          </Col>
          <Col xs={4} sm={3}>
            <Button
              variant="outline-secondary"
              size="sm"
              aria-label={`Remove milestone ${index + 1}`}
              onClick={() => {
                onRemove(milestone);
                onChange(milestones.filter((_, i) => i !== index));
              }}
            >
              Remove
            </Button>
          </Col>
        </Row>
      ))}
      <Button
        variant="outline-primary"
        size="sm"
        onClick={() => onChange([...milestones, { id: newMilestoneId(milestones), name: '', date: '' }])}
      >
        Add milestone
      </Button>
      <Form.Text className="d-block text-muted">
        A named date, like "Alex retires" or "Kids start college". Income
        ends and life event dates can use it instead of a date. Change it
        here, and every row that uses it moves too.
      </Form.Text>
    </Form.Group>
  );
};

export default MilestoneList;
