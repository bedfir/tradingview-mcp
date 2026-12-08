/** Read the active chart through existing read-only APIs. */
import { getState } from './chart.js';
import { getQuote, getOhlcv, getStudyValues } from './data.js';
import { getTargetInfo } from '../connection.js';
export { compareSnapshots } from './snapshot_diff.js';
export { readSnapshot, saveSnapshot } from './snapshot_store.js';
export { summarizeSnapshots } from './snapshot_timeline.js';
export { reviewSnapshots } from './snapshot_review.js';

function chartKey(state) {
  if (state?.success !== true || typeof state.symbol !== 'string' || !state.symbol.trim()
    || typeof state.resolution !== 'string' || !state.resolution.trim()) {
    throw new Error('Could not read the active chart context');
  }
  const studies = (state.studies || []).map(({ id, name }) => [id, name]);
  studies.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify([state.symbol, state.resolution, state.chartType, studies]);
}

function targetKey(target) {
  if (typeof target?.id !== 'string' || !target.id) {
    throw new Error('Could not identify the active chart target');
  }
  return target.id;
}

export async function createSnapshot({ count = 100, include_ohlcv = true, include_indicators = true, _deps } = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    throw new Error('count must be an integer between 1 and 500');
  }
  if (typeof include_ohlcv !== 'boolean' || typeof include_indicators !== 'boolean') {
    throw new Error('include_ohlcv and include_indicators must be booleans');
  }
  const deps = { getState, getQuote, getOhlcv, getStudyValues, getTargetInfo, now: () => new Date(), ..._deps };
  const started = deps.now().toISOString();
  // Establish a connection before starting concurrent reads. No symbol is passed
  // to getQuote: its symbol override would temporarily change the active chart.
  const state = await deps.getState();
  const initialKey = chartKey(state);
  const target = await deps.getTargetInfo();
  const initialTarget = targetKey(target);
  const sections = [['quote', () => deps.getQuote()]];
  if (include_ohlcv) sections.push(['ohlcv', () => deps.getOhlcv({ count, summary: true })]);
  if (include_indicators) sections.push(['indicators', () => deps.getStudyValues()]);

  const settled = await Promise.allSettled(sections.map(([, read]) => Promise.resolve().then(read)));
  // A detected navigation invalidates the whole result, including partial data.
  const finalState = await deps.getState();
  const finalTarget = await deps.getTargetInfo();
  if (chartKey(finalState) !== initialKey || targetKey(finalTarget) !== initialTarget) {
    throw new Error('Chart changed during snapshot collection. Keep the chart unchanged and retry.');
  }

  const data = {};
  const errors = {};
  for (let i = 0; i < sections.length; i++) {
    const [name] = sections[i];
    const outcome = settled[i];
    if (outcome.status === 'fulfilled' && outcome.value?.success === true) {
      data[name] = outcome.value;
    } else {
      const error = outcome.status === 'rejected' ? outcome.reason : outcome.value?.error;
      errors[name] = String(error?.message || error || 'No successful data returned');
      data[name] = null;
    }
  }
  if (data.quote && data.quote.symbol !== state.symbol) {
    throw new Error('Quote symbol does not match the chart snapshot. Keep the chart unchanged and retry.');
  }
  if (Object.keys(errors).length === sections.length) {
    throw new Error('Could not collect snapshot data: ' + Object.entries(errors).map(([name, error]) => name + ': ' + error).join('; '));
  }
  return {
    success: true,
    schema_version: 1,
    partial: Object.keys(errors).length > 0,
    started_at: started,
    captured_at: deps.now().toISOString(),
    target: { id: target.id },
    chart: state,
    ...data,
    errors,
  };
}
