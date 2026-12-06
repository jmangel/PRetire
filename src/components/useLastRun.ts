import { useEffect, useRef } from 'react';
import { FetcherWithComponents } from 'react-router-dom';
import { MonteCarloResponse } from '../calculators/MonteCarlo';
import { SavedSettings } from '../calculators/Settings';
import { ResultSummary, sameRun, summarizeRun } from '../resultSummary';

/**
 * The page's last run: the settings it used and its results, so they can be
 * kept with a saved scenario that has those settings.
 *
 * The settings are read as each run is submitted, whether by the Run button
 * (or Enter) or by picking a scenario, which runs it right away. A new
 * submit while a run is still going replaces it, so the results that come
 * back are always the last submit's.
 */
export const useLastRun = ({ fetcher, formId, readSettings, onRunFinished }: {
  fetcher: FetcherWithComponents<any>;
  formId: string;
  readSettings: () => SavedSettings | null;
  /** Called once a run's results are in. */
  onRunFinished: () => void;
}) => {
  const latest = useRef({ readSettings, onRunFinished, data: fetcher.data, state: fetcher.state });
  latest.current = { readSettings, onRunFinished, data: fetcher.data, state: fetcher.state };

  // The run in progress: its settings, the results on the page when it was
  // submitted, and whether the fetcher has started it yet.
  const running = useRef<{ settings: SavedSettings; dataBefore: unknown; started: boolean } | null>(null);
  const last = useRef<{ settings: SavedSettings; response: MonteCarloResponse } | null>(null);
  // The picked scenario's settings as saved, and as the form reads them back
  // once loaded. They can differ and still be the same plan: an older file,
  // or no income rows where the form always shows one blank row.
  const loaded = useRef<{ saved: SavedSettings; awaitingRun: boolean; asLoaded?: SavedSettings } | null>(null);

  /** Call as a run is submitted. */
  const submitted = () => {
    const settings = latest.current.readSettings();
    // A submit while a run is going replaces it, and the fetcher stays busy:
    // that counts as started.
    running.current = settings
      ? { settings, dataBefore: latest.current.data, started: latest.current.state !== 'idle' }
      : null;
    if (settings && loaded.current?.awaitingRun) {
      loaded.current.asLoaded = settings;
      loaded.current.awaitingRun = false;
    }
  };

  // The Run button and Enter submit the form itself.
  useEffect(() => {
    const form = document.getElementById(formId);
    if (!form) return undefined;
    const handleSubmit = () => submitted();
    form.addEventListener('submit', handleSubmit);
    return () => form.removeEventListener('submit', handleSubmit);
  }, [formId]);

  useEffect(() => {
    if (!running.current) return;
    if (fetcher.state !== 'idle') {
      running.current.started = true;
      return;
    }
    const { settings, dataBefore, started } = running.current;
    // No new results since the submit. If the fetcher was busy with it, the
    // run failed. If not, it hasn't started yet: the previous run's results
    // can land in the same update as a pick that starts a new run.
    if (!fetcher.data || fetcher.data === dataBefore) {
      if (started) running.current = null;
      return;
    }
    // New results are this run's, even if the page never showed it as
    // running: a quick run can start and finish within one update.
    running.current = null;
    last.current = { settings, response: fetcher.data as MonteCarloResponse };
    latest.current.onRunFinished();
  }, [fetcher.state, fetcher.data]);

  return {
    submitted,
    /** A saved scenario was loaded, and the run it starts is next. */
    loaded: (saved: SavedSettings) => {
      loaded.current = { saved, awaitingRun: true };
    },
    /** The summary of the last run, if it ran these settings. */
    summaryFor: (settings: SavedSettings): ResultSummary | undefined => {
      const run = last.current;
      if (!run) return undefined;
      const asLoaded = loaded.current?.asLoaded;
      const ranThese =
        sameRun(run.settings, settings) ||
        (!!asLoaded && sameRun(loaded.current!.saved, settings) && sameRun(run.settings, asLoaded));
      return ranThese ? summarizeRun(run.response, settings) : undefined;
    },
  };
};
