/**
 * Alerts from Pine levels: reads the horizontal levels that Pine indicators draw
 * on the chart and (optionally) creates a price alert on each of the closest ones.
 * Dry-run by default: nothing is created unless apply is true.
 */
import { getPineLines as _getPineLines, getQuote as _getQuote } from './data.js';
import { getState as _getState } from './chart.js';
import { create as _createAlert, list as _listAlerts } from './alerts.js';

const DEFAULT_MAX_ALERTS = 6;
const HARD_MAX_ALERTS = 20;

function positiveInt(value, name, fallback, max) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(name + ' must be an integer between 1 and ' + max);
  return value;
}

function alreadyAlerted(existing, symbol, price) {
  const short = String(symbol || '').split(':').pop();
  return existing.some((alert) => {
    if (alert.active === false) return false;
    if (short && !String(alert.symbol || '').includes(short)) return false;
    return JSON.stringify(alert.condition ?? {}).includes(String(price));
  });
}

export async function alertsFromLevels({ study_filter, max_alerts, within_pct, apply, _deps } = {}) {
  const deps = {
    getPineLines: _getPineLines, getQuote: _getQuote, getState: _getState, createAlert: _createAlert, listAlerts: _listAlerts, ..._deps,
  };
  if (study_filter !== undefined && (typeof study_filter !== 'string' || study_filter.trim() === '')) {
    throw new Error('study_filter must be a non-empty string');
  }
  const limit = positiveInt(max_alerts, 'max_alerts', DEFAULT_MAX_ALERTS, HARD_MAX_ALERTS);
  if (within_pct !== undefined && !(Number.isFinite(within_pct) && within_pct > 0 && within_pct <= 100)) {
    throw new Error('within_pct must be a number greater than 0 and at most 100');
  }
  if (apply !== undefined && typeof apply !== 'boolean') throw new Error('apply must be true or false');

  const state = await deps.getState();
  const quote = await deps.getQuote();
  const last = Number(quote?.last ?? quote?.close);
  if (!Number.isFinite(last) || last <= 0) throw new Error('Could not read the last price from the chart');

  const lines = await deps.getPineLines({ study_filter: study_filter?.trim() });
  const studies = lines?.studies || [];
  const seen = new Set();
  const levels = [];
  for (const study of studies) {
    for (const price of study.horizontal_levels || []) {
      if (!Number.isFinite(price) || seen.has(price)) continue;
      seen.add(price);
      levels.push({ study: study.name, price });
    }
  }
  if (levels.length === 0) {
    throw new Error('No horizontal Pine levels found' + (study_filter ? ' for "' + study_filter + '"' : '') + '. The indicator must be visible on the chart.');
  }

  const ranked = levels
    .map((level) => ({ ...level, distance_pct: Math.round(Math.abs(level.price - last) / last * 10000) / 100 }))
    .filter((level) => within_pct === undefined || level.distance_pct <= within_pct)
    .sort((a, b) => a.distance_pct - b.distance_pct)
    .slice(0, limit);

  let existing = [];
  let existing_checked = true;
  try { existing = (await deps.listAlerts())?.alerts || []; } catch { existing_checked = false; }

  const planned = ranked.map((level) => ({
    study: level.study,
    price: level.price,
    distance_pct: level.distance_pct,
    side: level.price > last ? 'above' : level.price < last ? 'below' : 'at_price',
    message: (level.study + ': ' + level.price).slice(0, 120),
    status: alreadyAlerted(existing, state?.symbol, level.price) ? 'already_exists' : 'planned',
  }));

  const applied = apply === true;
  if (applied) {
    for (const item of planned) {
      if (item.status !== 'planned') continue;
      try {
        const result = await deps.createAlert({ condition: 'crossing', price: item.price, message: item.message });
        item.status = result?.success ? 'created' : 'failed';
        if (result?.success) item.alert_id = result.alert_id ?? null;
        else item.error = result?.error || 'unknown error';
      } catch (error) {
        item.status = 'failed';
        item.error = error.message;
      }
    }
  }

  const count = (status) => planned.filter((item) => item.status === status).length;
  return {
    success: !applied || count('failed') === 0,
    applied,
    symbol: state?.symbol ?? null,
    last,
    studies_scanned: studies.length,
    levels_found: levels.length,
    existing_alerts_checked: existing_checked,
    planned_count: planned.length,
    created: count('created'),
    failed: count('failed'),
    skipped_existing: count('already_exists'),
    alerts: planned,
    note: applied ? undefined : 'Dry run: nothing was created. Call again with apply=true to create the alerts with status "planned".',
  };
}
