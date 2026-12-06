import { JOB_FIELD_NAMES } from '../MonteCarlo';
import { MonteCarloSettings, milestoneDate } from '../Settings';

/**
 * The form data the form submits for these settings, for the golden tests,
 * which don't render the form. MonteCarloForm.golden.test checks it against
 * what the real form submits.
 *
 * As in the form: switches and the "or on a date if sooner" box submit their
 * row index, and only when checked. The retirement date is disabled (so
 * left out) unless the plan retires on a date, and "No later than" unless
 * the plan retires when ready and has one. Every row submits an end kind
 * and date, or a life event date kind and date, even when the date isn't
 * used. The form always shows at least one row of each list, so an empty
 * income or life event list submits one blank row. (Every scenario has
 * asset classes.) A row on a named milestone submits that milestone's date,
 * as a date.
 */
export const formDataFor = (settings: MonteCarloSettings) => {
  const formData = new FormData();
  formData.append('startingBalance', settings.startingBalance);
  formData.append('monthlyExpenses', settings.monthlyExpenses);
  formData.append('endYear', settings.endYear);
  const { retirement } = settings;
  formData.append('retirement[mode]', retirement.mode);
  if (retirement.mode === 'date') formData.append('retirement[date]', retirement.date);
  if (retirement.mode === 'ready' && retirement.noLaterThan !== '') {
    formData.append('retirement[noLaterThan]', retirement.noLaterThan);
  }
  formData.append('retirement[confidence]', retirement.confidence);
  settings.milestones.forEach((milestone) => {
    formData.append('milestones[][name]', milestone.name);
    formData.append('milestones[][date]', milestone.date);
  });

  const atLeastOne = <T,>(rows: T[], blank: T) => (rows.length > 0 ? rows : [blank]);

  atLeastOne(settings.jobs, {
    name: '', postTaxAnnualIncome: '', adjustForInflation: false, startDate: '',
    end: { kind: 'retirement', date: '' },
  }).forEach((job, index) => {
    JOB_FIELD_NAMES.forEach((field) => {
      if (field === 'adjustForInflation') {
        if (job.adjustForInflation) formData.append('jobs[][adjustForInflation]', String(index));
      } else {
        formData.append(`jobs[][${field}]`, String(job[field] ?? ''));
      }
    });
    const { end } = job;
    if (end.kind === 'milestone') {
      formData.append('jobs[][endKind]', 'date');
      formData.append('jobs[][endDate]', milestoneDate(settings.milestones, end.id));
      return;
    }
    formData.append('jobs[][endKind]', end.kind);
    formData.append('jobs[][endDate]', end.kind === 'never' ? '' : end.date);
    if (end.kind === 'retirement' && end.date !== '') formData.append('jobs[][endsSooner]', String(index));
  });
  atLeastOne(settings.life_events, {
    name: '', balanceChange: '', monthlyExpensesChange: '', on: { kind: 'date', date: '' },
  }).forEach((event) => {
    formData.append('life_events[][name]', event.name);
    const { on } = event;
    formData.append('life_events[][onKind]', on.kind === 'milestone' ? 'date' : on.kind);
    let date = '';
    if (on.kind === 'date') date = on.date;
    else if (on.kind === 'milestone') date = milestoneDate(settings.milestones, on.id);
    formData.append('life_events[][date]', date);
    formData.append('life_events[][balanceChange]', event.balanceChange);
    formData.append('life_events[][monthlyExpensesChange]', event.monthlyExpensesChange);
  });
  formData.append('inflation[averageAnnualReturnPercentage]', settings.inflation.averageAnnualReturnPercentage);
  formData.append('inflation[standardDeviationPercentage]', settings.inflation.standardDeviationPercentage);
  settings.asset_classes.forEach((assetClass) => {
    formData.append('asset_classes[][name]', assetClass.name);
    formData.append('asset_classes[][allocationPercentage]', assetClass.allocationPercentage);
    formData.append('asset_classes[][averageAnnualReturnPercentage]', assetClass.averageAnnualReturnPercentage);
    formData.append('asset_classes[][standardDeviationPercentage]', assetClass.standardDeviationPercentage);
  });
  return formData;
};
