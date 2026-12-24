import { useEffect, useMemo, useState } from 'react';
import {
  RestoreResult,
  SavedScenario,
  SavedScenarios,
  loadScenarios,
  mergeScenarios,
  newScenarioId,
  requestPersistentStorage,
  storeScenarios,
  tagsSavedAt,
  toBackup,
  STORAGE_KEY,
} from '../savedScenarios';
import {
  ConfirmedTagChange,
  ScenarioTags,
  TagChange,
  TagChangeResult,
  applyTagChange,
  describeTagChange,
  emptyTags,
  hasTagOf,
  hasTags,
  sameDimensionTags,
  scenarioCount,
  tagChangeProblem,
  tagMergeTarget,
  tagVocabulary,
  trimmedChange,
  withSharedSpelling,
} from '../scenarioTags';
import { ScenarioDialogMode, TagTwin } from './ScenarioTagsDialog';
import { ResultSummary } from '../resultSummary';

/** Have the browser save `data` as a JSON file. */
export const downloadJson = (fileName: string, data: unknown) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/** One sentence saying what restoring a backup did, leaving out what didn't happen. */
const describeRestore = (
  { added, updated, keptNewer, unchanged, renamed }: Omit<RestoreResult<unknown>, 'saved'>,
  fileName: string,
  leftOut: number
) => {
  const parts = [
    added > 0 && `added ${scenarioCount(added)}`,
    updated > 0 && `updated ${scenarioCount(updated)} with newer copies`,
    keptNewer > 0 && `kept ${scenarioCount(keptNewer)} saved here because ${keptNewer === 1 ? 'it was' : 'they were'} newer than the backup`,
    renamed > 0 && `added "(restored)" to ${renamed === 1 ? 'one name' : `${renamed} names`} another scenario already had`,
    leftOut > 0 && `left out ${scenarioCount(leftOut)} that ${leftOut === 1 ? "isn't" : "aren't"} valid`,
  ].filter(Boolean);
  if (parts.length > 0) return `From ${fileName}: ${parts.join('; ')}.`;
  return unchanged > 0
    ? `Everything in ${fileName} is already saved here.`
    : `Nothing to restore from ${fileName}: it has no saved scenarios.`;
};

const changedElsewhere = (name: string) =>
  `"${name}" was saved with other settings in another tab, so it isn't picked anymore. The form keeps your settings. To load the new settings, pick it again.`;
const TAGS_CHANGED_ELSEWHERE = 'Another tab changed these tags. The list now shows them; check it and try again.';
const deletedElsewhere = (name: string) => `"${name}" was deleted in another tab, so its tags weren't saved.`;

const STORAGE_REFUSED = "Couldn't save: this browser is blocking or out of storage for this site.";

/** What the saved scenarios need from the form they save and load. */
export type ScenarioFormHooks<Settings> = {
  /** The form's current settings, or null if the form isn't there. */
  readSettings: () => Settings | null;
  /** Fill the form with a scenario's settings and run it. */
  loadScenario: (scenario: SavedScenario<Settings>) => void;
  /** A scenario was saved under a new name. */
  onNamed: (name: string) => void;
  /** A scenario's name changed. */
  onRenamed: (oldName: string, newName: string) => void;
  /** The scenario with this name was deleted. */
  onDeleted: (name: string) => void;
  /** Show a message by the Import button, where restoring a backup starts. */
  showMessage: (message: string) => void;
  showError: (message: string) => void;
  /** How two scenarios' settings differ, in words. */
  describeDifferences: (a: Settings, b: Settings) => string[];
  /** Whether two scenarios' settings are the same, field for field. */
  sameSettings: (a: Settings, b: Settings) => boolean;
  /** The summary of the results on the page, if they came from these settings. */
  summaryFor: (settings: Settings) => ResultSummary | undefined;
};

/**
 * The scenario with new tags, saved as a tag edit: the tags get their own
 * time, and the settings time stays. A backup restore goes by that time.
 * Empty tags are left out.
 */
const asTagEdit = <Settings,>(
  { tags: _old, ...rest }: SavedScenario<Settings>,
  tags: ScenarioTags | undefined,
  tagsTime: string
): SavedScenario<Settings> => (tags && hasTags(tags) ? { ...rest, tags, tagsSavedAt: tagsTime } : { ...rest, tagsSavedAt: tagsTime });

/** The settings of the picked scenario that this tab has, and their save time. */
type PickedCopy<Settings> = { savedAt: string; settings: Settings };

/** A message about the last thing done with the scenario bar, shown right under it. */
export type ScenarioNotice = { text: string; isError: boolean };

/**
 * The scenarios saved in this browser, which one is picked, and everything
 * that changes them. Every change is applied to what's in storage at that
 * moment rather than to this tab's copy, so a tab with an old list can't undo
 * what another tab saved, and each tab follows the others' changes.
 */
export const useSavedScenarios = <Settings,>(
  isSettings: (value: unknown) => value is Settings,
  form: ScenarioFormHooks<Settings>
) => {
  const [saved, setSaved] = useState<SavedScenarios<Settings>>(() => loadScenarios(isSettings));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The picked scenario's settings and their time when this tab last
  // loaded or saved it. If the stored time changes without this tab,
  // another tab saved (or restored a backup) for it.
  const [pickedCopy, setPickedCopy] = useState<PickedCopy<Settings> | null>(null);
  const pick = (id: string | null, copy: PickedCopy<Settings> | null = null) => {
    setSelectedId(id);
    setPickedCopy(copy);
  };
  const copyOf = ({ savedAt, settings }: SavedScenario<Settings>): PickedCopy<Settings> => ({ savedAt, settings });
  // Whether another tab saved other settings for the picked scenario than
  // the ones this tab has. A save there with the same settings (or a
  // restore of them) only moves the time.
  const changedSincePicked = (stored: SavedScenario<Settings>) =>
    !!pickedCopy &&
    stored.savedAt !== pickedCopy.savedAt &&
    !form.sameSettings(pickedCopy.settings, stored.settings);
  const [notice, setNotice] = useState<ScenarioNotice | null>(null);
  const [dialog, setDialog] = useState<ScenarioDialogMode | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const tell = (text: string) => setNotice({ text, isError: false });
  const warn = (text: string) => setNotice({ text, isError: true });

  // Another tab saved, renamed or deleted a scenario: show the same list here.
  // If the picked scenario is gone, nothing is picked anymore.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      const latest = loadScenarios(isSettings);
      setSaved(latest);
      setSelectedId((id) => (latest.scenarios.some((scenario) => scenario.id === id) ? id : null));
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [isSettings]);

  // Saved scenarios change through here (and changeTag, which keeps a new
  // spelling), so what's shown always matches what's stored. The change is
  // applied to what's in storage now. Returns
  // false, with an error shown, if the browser refused.
  const update = (
    change: (current: SavedScenarios<Settings>) => SavedScenarios<Settings>,
    showError: (message: string) => void = warn
  ) => {
    // A tag typed against this tab's older list gets the spelling another
    // tab may have saved since. The spellings stored before the change win,
    // wherever in the list the changed scenario sits.
    const current = loadScenarios(isSettings);
    const changed = change(current);
    const next = {
      ...changed,
      scenarios: withSharedSpelling([...current.scenarios, ...changed.scenarios]).slice(current.scenarios.length),
    };
    if (!storeScenarios(next)) {
      showError(STORAGE_REFUSED);
      return false;
    }
    setSaved(next);
    return true;
  };

  const selected = saved.scenarios.find((scenario) => scenario.id === selectedId);

  // Another tab saved other settings for the picked scenario. If it stays
  // picked, a Save here writes this tab's older settings over them, so it
  // is unpicked. The form isn't changed, so nothing typed here is lost.
  // If only the time moved, it stays picked with the new time.
  const moved = !!selected && !!pickedCopy && selected.savedAt !== pickedCopy.savedAt;
  const stale = moved && changedSincePicked(selected);
  useEffect(() => {
    if (!moved || !selected) return;
    if (!stale) {
      setPickedCopy({ savedAt: selected.savedAt, settings: selected.settings });
      return;
    }
    setSelectedId(null);
    setPickedCopy(null);
    setNotice({ text: changedElsewhere(selected.name), isError: true });
  }, [moved, stale, selected]);

  const vocabulary = useMemo(() => tagVocabulary(saved.scenarios), [saved.scenarios]);

  // Start from the picked scenario's tags, so "the same plan but married" is one change.
  // A message left from before the dialog opened isn't about what it saves.
  const openSaveAs = () => {
    setNotice(null);
    setDialog({ kind: 'saveAs', tags: selected?.tags ?? emptyTags(), copiedFrom: hasTags(selected?.tags) ? selected?.name : undefined });
  };

  /** Opens Save as with these tags and name, and a note on where the scenario starts from. */
  const openSaveAsWith = (start: { tags: ScenarioTags; name: string; note: string }) => {
    setNotice(null);
    setDialog({ kind: 'saveAs', ...start });
  };

  const openEditTags = (id: string) => {
    const scenario = saved.scenarios.find((candidate) => candidate.id === id);
    if (!scenario) return;
    setNotice(null);
    setDialog({ kind: 'editTags', scenarioId: id, name: scenario.name, tags: scenario.tags ?? emptyTags() });
  };

  // Another tab deleted the scenario whose tags are being edited.
  const editingGone =
    dialog?.kind === 'editTags' && !saved.scenarios.some((scenario) => scenario.id === dialog.scenarioId);
  const editingName = dialog?.kind === 'editTags' ? dialog.name : '';
  useEffect(() => {
    if (!editingGone) return;
    setDialog(null);
    setNotice({ text: deletedElsewhere(editingName), isError: true });
  }, [editingGone, editingName]);

  /**
   * Another scenario with exactly these dimension tags, and how its settings
   * differ from the ones being saved: the form's when saving a new scenario,
   * the scenario's own when editing its tags.
   */
  const findTwin = (tags: ScenarioTags, mode: ScenarioDialogMode): TagTwin | null => {
    if (Object.keys(tags.dimensions).length === 0) return null;
    const editingId = mode.kind === 'editTags' ? mode.scenarioId : undefined;
    const twin = saved.scenarios.find((scenario) => scenario.id !== editingId && sameDimensionTags(scenario.tags, tags));
    if (!twin) return null;
    const ours = editingId
      ? saved.scenarios.find((scenario) => scenario.id === editingId)?.settings
      : form.readSettings();
    return { name: twin.name, differences: ours ? form.describeDifferences(ours, twin.settings) : [] };
  };

  const select = (id: string | null) => {
    const scenario = saved.scenarios.find((candidate) => candidate.id === id);
    pick(id, scenario ? copyOf(scenario) : null);
    if (!scenario) return;
    form.loadScenario(scenario);
    tell(`Loaded "${scenario.name}".`);
  };

  const save = () => {
    const settings = form.readSettings();
    if (!selected || !settings) return;
    // The check above runs when the browser says another tab changed the
    // scenarios. A tab can miss that (for example, a page the browser kept
    // and showed again on Back), so check what's stored now too.
    const latest = loadScenarios(isSettings);
    const storedCopy = latest.scenarios.find((scenario) => scenario.id === selected.id);
    if (storedCopy && changedSincePicked(storedCopy)) {
      setSaved(latest);
      pick(null);
      warn(changedElsewhere(storedCopy.name));
      return;
    }
    const savedAt = new Date().toISOString();
    // The results on the page go with the settings only if they came from them.
    const summary = form.summaryFor(settings);
    // The tags keep their own time: a scenario from before tags had one
    // takes it from the settings' last save.
    const withSettings = ({ summary: _old, ...scenario }: SavedScenario<Settings>): SavedScenario<Settings> =>
      ({ ...scenario, settings, savedAt, tagsSavedAt: tagsSavedAt(scenario), ...(summary ? { summary } : {}) });
    // Only the settings (and the results that go with them) change, on the
    // copy in storage, so a rename or tag edit another tab just made stays. If another tab deleted it
    // meanwhile, saving puts it back.
    const stored = update((current) => ({
      ...current,
      scenarios: current.scenarios.some((scenario) => scenario.id === selected.id)
        ? current.scenarios.map((scenario) => (scenario.id === selected.id ? withSettings(scenario) : scenario))
        : [...current.scenarios, withSettings(selected)],
    }));
    if (!stored) return;
    setPickedCopy({ savedAt, settings });
    tell(`Saved "${selected.name}".`);
  };

  const saveAs = (name: string, tags?: ScenarioTags) => {
    const settings = form.readSettings();
    if (!settings) return;
    const created: SavedScenario<Settings> = {
      id: newScenarioId(),
      name,
      savedAt: new Date().toISOString(),
      settings,
      ...(hasTags(tags) ? { tags } : {}),
    };
    const summary = form.summaryFor(settings);
    if (summary) created.summary = summary;
    const stored = update((current) => ({ ...current, scenarios: [...current.scenarios, created] }));
    if (!stored) return;
    setDialog(null);
    requestPersistentStorage();
    pick(created.id, copyOf(created));
    form.onNamed(name);
    tell(`Saved "${name}".`);
  };

  /**
   * The page just ran. If it ran the picked scenario as saved, its results
   * are kept with it. Only the summary changes: running isn't an edit, so
   * savedAt stays. If the browser refuses, the summary just isn't kept.
   */
  const noteRun = () => {
    if (!selectedId) return;
    const scenario = loadScenarios(isSettings).scenarios.find((candidate) => candidate.id === selectedId);
    const summary = scenario && form.summaryFor(scenario.settings);
    if (!summary) return;
    update(
      (latest) => ({
        ...latest,
        scenarios: latest.scenarios.map((candidate) => (candidate.id === selectedId ? { ...candidate, summary } : candidate)),
      }),
      () => {}
    );
  };

  const rename = (name: string) => {
    if (!selected) return;
    const stored = update((current) => ({
      ...current,
      scenarios: current.scenarios.map((scenario) =>
        scenario.id === selected.id ? { ...scenario, name } : scenario
      ),
    }));
    if (!stored) return;
    form.onRenamed(selected.name, name);
    tell(`Renamed "${selected.name}" to "${name}".`);
  };

  // Editing tags saves them with their own time, so a backup's older tags
  // won't undo the edit, and a backup's newer settings still restore.
  const setTags = (id: string, tags: ScenarioTags) => {
    const scenario = saved.scenarios.find((candidate) => candidate.id === id);
    if (!scenario) return;
    const tagsTime = new Date().toISOString();
    // Another tab may have deleted it just before this tab heard about it.
    let gone = false;
    const stored = update((current) => {
      gone = !current.scenarios.some((candidate) => candidate.id === id);
      return {
        ...current,
        scenarios: current.scenarios.map((candidate) => (candidate.id === id ? asTagEdit(candidate, tags, tagsTime) : candidate)),
      };
    });
    if (!stored) return;
    setDialog(null);
    if (gone) warn(deletedElsewhere(scenario.name));
    else tell(`Saved the tags for "${scenario.name}".`);
  };

  /**
   * Renames or removes a tag on every scenario that has it, as a tag edit
   * on each: they get a new tag time, and their settings time stays. It's
   * applied to what's stored now, so it covers what another tab saved.
   * `confirmed` is what the user agreed to: whether it merges, and how many
   * scenarios have the tag. If what's stored says otherwise (another tab
   * changed tags since this tab heard), nothing changes and the user is
   * asked again. Returns what it did, or why it couldn't.
   */
  const changeTag = (requested: TagChange, confirmed: ConfirmedTagChange): TagChangeResult => {
    const change = trimmedChange(requested);
    const current = loadScenarios(isSettings);
    const problem = tagChangeProblem(current.scenarios, change);
    if (problem) {
      setSaved(current);
      return { error: problem };
    }
    const merged = !!tagMergeTarget(current.scenarios, change);
    const count = current.scenarios.filter((scenario) => hasTagOf(scenario.tags, change)).length;
    if (merged !== confirmed.merge || count !== confirmed.count) {
      setSaved(current);
      return { error: TAGS_CHANGED_ELSEWHERE };
    }
    const tagsTime = new Date().toISOString();
    const changed = current.scenarios.map((scenario): SavedScenario<Settings> => {
      const tags = scenario.tags && applyTagChange(scenario.tags, change);
      return !tags || tags === scenario.tags ? scenario : asTagEdit(scenario, tags, tagsTime);
    });
    // The change gave every scenario with the tag the new spelling, so it
    // wins over the spelling stored before (unlike other changes; see
    // update). A scenario whose spelling that changes is a tag edit too.
    const scenarios = withSharedSpelling(changed).map((scenario, i) =>
      JSON.stringify(scenario.tags) === JSON.stringify(changed[i].tags) ? scenario : asTagEdit(scenario, scenario.tags, tagsTime)
    );
    const next = { ...current, scenarios };
    if (!storeScenarios(next)) return { error: STORAGE_REFUSED };
    setSaved(next);
    const message = describeTagChange(change, count, merged);
    tell(message);
    return { message };
  };

  // Deleting leaves the form as it is, so the settings aren't lost if the
  // user wants to save them again.
  const remove = () => {
    if (!selected) return;
    const stored = update((current) => ({
      ...current,
      scenarios: current.scenarios.filter((scenario) => scenario.id !== selected.id),
    }));
    if (!stored) return;
    pick(null);
    form.onDeleted(selected.name);
    tell(`Deleted "${selected.name}".`);
  };

  const exportAll = () => {
    const now = new Date();
    const fileName = `pretire-scenarios-backup-${now.toISOString().slice(0, 10)}.json`;
    // Back up what's in storage now, which includes other tabs' saves.
    const current = loadScenarios(isSettings);
    downloadJson(fileName, toBackup(current));
    const exported = `Exported ${current.scenarios.length} saved scenario(s) as ${fileName}.`;
    const recorded = update((latest) => ({ ...latest, lastBackupAt: now.toISOString() }));
    if (recorded) {
      tell(`${exported} Import it to restore them.`);
    } else {
      // The file was still saved; only the "Last backed up" date wasn't.
      warn(
        `${exported} Couldn't record the backup date: this browser is blocking or out of storage for this site.`
      );
    }
  };

  /** Restores a backup's scenarios; `leftOut` counts those it had that weren't valid. */
  const restore = (restored: Array<SavedScenario<Settings>>, fileName: string, leftOut = 0) => {
    let result: RestoreResult<Settings> | undefined;
    let replacedPicked: string | undefined;
    setNotice(null);
    const stored = update((current) => {
      result = mergeScenarios(current, restored);
      // If the backup's newer copy replaced the picked scenario, the form
      // still shows the old settings, and Save would write them over the
      // restored copy. So it's unpicked until the user picks it again.
      const before = current.scenarios.find((scenario) => scenario.id === selectedId);
      const after = result.saved.scenarios.find((scenario) => scenario.id === selectedId);
      if (before && after && after.savedAt !== before.savedAt) replacedPicked = after.name;
      return result.saved;
    }, form.showError);
    if (!stored || !result) return;
    if (replacedPicked) pick(null);
    form.showMessage(
      describeRestore(result, fileName, leftOut) +
        (replacedPicked
          ? ` The backup had a newer copy of "${replacedPicked}", so it's no longer picked; pick it again to load the restored settings.`
          : '')
    );
  };

  return {
    scenarios: saved.scenarios,
    lastBackupAt: saved.lastBackupAt,
    notice,
    vocabulary,
    dialog,
    libraryOpen,
    toggleLibrary: () => setLibraryOpen((open) => !open),
    openSaveAs,
    openSaveAsWith,
    openEditTags,
    closeDialog: () => setDialog(null),
    findTwin,
    selectedId,
    selected,
    select,
    noteRun,
    save,
    saveAs,
    setTags,
    changeTag,
    rename,
    remove,
    exportAll,
    restore,
  };
};
