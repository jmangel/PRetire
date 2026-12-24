import { FormEvent, useState } from 'react';
import { Alert, Badge, Button, Form, Modal } from 'react-bootstrap';
import {
  ScenarioTags,
  TagChange,
  scenarioCount,
  tagChangeProblem,
  tagChangeSubject,
  tagCounts,
  tagMergeTarget,
  trimmedChange,
} from '../scenarioTags';

type TagScenario = { name: string; tags?: ScenarioTags };

/** One tag in the list: what a rename or a remove of it changes. */
type TagItem = {
  key: string;
  text: string;
  count: number;
  rename: (to: string) => TagChange;
  remove: TagChange;
  /** What a merge makes of the two, for the question before it: "one value". */
  oneOf: string;
};

/**
 * Rename or remove a dimension, a value or a label on every scenario that
 * has it. A rename to a tag that's already used merges the two, and that,
 * like a remove, asks first. There's no undo: a backup is the way back.
 */
const ManageTagsDialog = ({ scenarios, onChange, onClose }: {
  scenarios: TagScenario[];
  /** Makes the change; returns what it did, or why it couldn't. */
  onChange: (change: TagChange) => { message: string } | { error: string };
  onClose: () => void;
}) => {
  // The tag being renamed, and the name typed for it.
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  // The change waiting for a yes: a merge or a remove.
  const [asking, setAsking] = useState<{ key: string; change: TagChange; question: string; action: string } | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const counts = tagCounts(scenarios);
  const items: Array<{ item: TagItem; values?: TagItem[] }> = counts.dimensions.map((dimension) => ({
    item: {
      key: `dimension:${dimension.name}`,
      text: dimension.name,
      count: dimension.count,
      rename: (to) => ({ kind: 'renameDimension', from: dimension.name, to }),
      remove: { kind: 'removeDimension', dimension: dimension.name },
      oneOf: 'one dimension',
    },
    values: dimension.values.map((value) => ({
      key: `value:${dimension.name}:${value.value}`,
      text: value.value,
      count: value.count,
      rename: (to) => ({ kind: 'renameValue', dimension: dimension.name, from: value.value, to }),
      remove: { kind: 'removeValue', dimension: dimension.name, value: value.value },
      oneOf: 'one value',
    })),
  }));
  const labels: TagItem[] = counts.labels.map((label) => ({
    key: `label:${label.label}`,
    text: label.label,
    count: label.count,
    rename: (to) => ({ kind: 'renameLabel', from: label.label, to }),
    remove: { kind: 'removeLabel', label: label.label },
    oneOf: 'one tag',
  }));

  const reset = () => {
    setEditing(null);
    setAsking(null);
    setError(null);
    setMessage(null);
  };

  const apply = (key: string, change: TagChange) => {
    const result = onChange(change);
    if ('error' in result) {
      setAsking(null);
      setError({ key, text: result.error });
      return;
    }
    reset();
    setMessage(result.message);
  };

  const submitRename = (item: TagItem) => (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const change = trimmedChange(item.rename(editing.text));
    if ('to' in change && change.to === item.text) {
      reset();
      return;
    }
    const problem = tagChangeProblem(scenarios, change);
    if (problem) {
      setError({ key: item.key, text: problem });
      return;
    }
    const target = tagMergeTarget(scenarios, change);
    if (!target) {
      apply(item.key, change);
      return;
    }
    setError(null);
    setAsking({
      key: item.key,
      change,
      question: `"${target.text}" is already used by ${scenarioCount(target.count)}. Rename "${tagChangeSubject(change)}" (${scenarioCount(item.count)}) to it, so they are ${item.oneOf}?`,
      action: 'Merge',
    });
  };

  const askRemove = (item: TagItem) => {
    reset();
    setAsking({
      key: item.key,
      change: item.remove,
      question: `Remove "${tagChangeSubject(item.remove)}" from ${scenarioCount(item.count)}?`,
      action: 'Remove',
    });
  };

  const row = (item: TagItem, indent: boolean) => {
    const subject = tagChangeSubject(item.remove);
    return (
      <li key={item.key} className={`py-1 ${indent ? 'ms-4' : 'border-top mt-1 pt-2 fw-medium'}`}>
        {editing?.key === item.key ? (
          <Form onSubmit={submitRename(item)} className="d-flex flex-wrap align-items-center gap-2">
            <Form.Control
              size="sm"
              style={{ width: 'auto' }}
              aria-label={`New name for "${subject}"`}
              value={editing.text}
              autoFocus
              onChange={(event) => {
                setEditing({ key: item.key, text: event.target.value });
                setAsking(null);
                setError(null);
              }}
            />
            <Button size="sm" type="submit">Save</Button>
            <Button size="sm" variant="link" onClick={reset}>Cancel</Button>
          </Form>
        ) : (
          <div className="d-flex flex-wrap align-items-center gap-2">
            <span>{item.text}</span>
            <Badge bg="light" text="dark" className="fw-normal">{scenarioCount(item.count)}</Badge>
            <Button
              size="sm"
              variant="link"
              className="py-0"
              aria-label={`Rename "${subject}"`}
              onClick={() => {
                reset();
                setEditing({ key: item.key, text: item.text });
              }}
            >
              Rename
            </Button>
            <Button
              size="sm"
              variant="link"
              className="py-0 text-danger"
              aria-label={`Remove "${subject}"`}
              onClick={() => askRemove(item)}
            >
              Remove
            </Button>
          </div>
        )}
        {error?.key === item.key && <div className="small text-danger mt-1" role="alert">{error.text}</div>}
        {asking?.key === item.key && (
          <div className="small mt-1 d-flex flex-wrap align-items-center gap-2">
            <span>{asking.question}</span>
            <Button size="sm" variant={asking.action === 'Remove' ? 'danger' : 'primary'} onClick={() => apply(item.key, asking.change)}>
              {asking.action}
            </Button>
            <Button size="sm" variant="link" onClick={() => setAsking(null)}>Cancel</Button>
          </div>
        )}
      </li>
    );
  };

  const empty = items.length === 0 && labels.length === 0;
  return (
    <Modal show onHide={onClose} aria-labelledby="manage-tags-title" scrollable>
      <Modal.Header closeButton>
        <Modal.Title id="manage-tags-title" as="h5">Manage tags</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {message && <Alert variant="success" className="py-2 small" role="status">{message}</Alert>}
        {empty ? (
          <div className="text-muted">No tags yet. Add them with "Save as new…" or "Edit tags".</div>
        ) : (
          <>
            <p className="small text-muted mb-2">
              A change applies to every scenario that has the tag. Renaming a tag to one that's already used
              merges them. There's no undo; export a backup first if you want a way back.
            </p>
            {items.length > 0 && (
              <ul className="list-unstyled mb-2" aria-label="Dimensions">
                {items.map(({ item, values }) => [row(item, false), ...(values ?? []).map((value) => row(value, true))])}
              </ul>
            )}
            {labels.length > 0 && (
              <>
                <div className="small text-muted mt-3">Tags</div>
                <ul className="list-unstyled" aria-label="Tags">{labels.map((label) => row(label, false))}</ul>
              </>
            )}
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>Done</Button>
      </Modal.Footer>
    </Modal>
  );
};

export default ManageTagsDialog;
