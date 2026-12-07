/** Compare saved snapshots locally; never connects to TradingView. */
const metricNames = ['open', 'close', 'high', 'low', 'range', 'avg_volume'];

function numeric(value) {
  if (typeof value === 'string') {
    const text = value.trim().replace(/^\u2212/, '-');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
    value = Number(text);
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function change(before, after) {
  const first = numeric(before);
  const last = numeric(after);
  if (first === null || last === null) return null;
  const difference = last - first;
  return Number.isFinite(difference) ? Number(difference.toPrecision(12)) : null;
}

function validate(report, label) {
  if (!report || report.schema_version !== 1 || report.success !== true || typeof report.partial !== 'boolean') {
    throw new Error(label + ' must be a successful schema-version-1 snapshot');
  }
  if (typeof report.chart?.symbol !== 'string' || !report.chart.symbol.trim()
    || typeof report.chart?.resolution !== 'string' || !report.chart.resolution.trim()) {
    throw new Error(label + ' has no valid chart context');
  }
  const time = typeof report.captured_at === 'string' ? Date.parse(report.captured_at) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString() !== report.captured_at) {
    throw new Error(label + ' has no valid captured_at UTC timestamp');
  }
  for (const section of ['quote', 'ohlcv', 'indicators']) {
    if (report[section] != null && report[section].success !== true) {
      throw new Error(label + ' contains an unsuccessful ' + section + ' section');
    }
  }
  if (report.quote && report.quote.symbol !== report.chart.symbol) {
    throw new Error(label + ' quote symbol does not match its chart');
  }
  if (report.quote && numeric(report.quote.last ?? report.quote.close) === null) {
    throw new Error(label + ' quote prices must be finite numbers');
  }
  if (report.ohlcv && metricNames.some((metric) => numeric(report.ohlcv[metric]) === null)) {
    throw new Error(label + ' OHLCV summary metrics must be finite numbers');
  }
  return time;
}

function studyMap(section, label) {
  if (!section) return null;
  if (!Array.isArray(section.studies)) throw new Error(label + ' indicator studies must be an array');
  const result = new Map();
  for (const study of section.studies) {
    if (!study || typeof study.id !== 'string' || !study.id || !study.values || typeof study.values !== 'object' || Array.isArray(study.values)) {
      throw new Error(label + ' indicators require stable string IDs and value objects');
    }
    if (result.has(study.id)) throw new Error(label + ' contains duplicate indicator ID: ' + study.id);
    result.set(study.id, study);
  }
  return result;
}

function membership(report) {
  if (!Array.isArray(report.chart.studies)) return null;
  const result = new Map();
  for (const study of report.chart.studies) {
    if (!study || typeof study.id !== 'string' || !study.id || result.has(study.id)) return null;
    result.set(study.id, study);
  }
  return result;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

// Shared by the offline timeline so validation and value parsing stay consistent.
export { validate as validateSnapshot, numeric as snapshotNumber, change as snapshotChange,
  studyMap as snapshotStudyMap, membership as snapshotMembership, canonical as canonicalSnapshotValue };

function indicatorChanges(before, after, firstStudies, lastStudies) {
  const firstMembership = membership(before);
  const lastMembership = membership(after);
  const membershipKnown = firstMembership !== null && lastMembership !== null;
  const contradictory = membershipKnown && [...firstStudies.keys()].some((id) => lastStudies.has(id)
    && firstMembership.has(id) !== lastMembership.has(id));
  const membershipAvailable = membershipKnown && !contradictory;
  const result = { membership_available: membershipAvailable, added: [], removed: [], changed: [], values_unavailable: [] };
  const ids = new Set([...firstStudies.keys(), ...lastStudies.keys(), ...(firstMembership?.keys() || []), ...(lastMembership?.keys() || [])]);
  for (const id of ids) {
    const previous = firstStudies.get(id);
    const study = lastStudies.get(id);
    const name = lastMembership?.get(id)?.name || study?.name || firstMembership?.get(id)?.name || previous?.name;
    if (membershipAvailable && !previous && !firstMembership.has(id) && lastMembership.has(id)) {
      result.added.push({ id, name });
      continue;
    }
    if (membershipAvailable && !study && firstMembership.has(id) && !lastMembership.has(id)) {
      result.removed.push({ id, name });
      continue;
    }
    if (!previous || !study) {
      result.values_unavailable.push({ id, name, side: !previous && !study ? 'both' : !previous ? 'before' : 'after' });
      continue;
    }
    const inputsAvailable = previous.inputs != null && study.inputs != null;
    const inputsChanged = inputsAvailable && JSON.stringify(canonical(previous.inputs)) !== JSON.stringify(canonical(study.inputs));
    const fields = [...new Set([...Object.keys(previous.values), ...Object.keys(study.values)])].sort();
    const own = (values, field) => Object.hasOwn(values, field) ? values[field] : undefined;
    const values = fields.filter((field) => own(previous.values, field) !== own(study.values, field)).map((field) => ({
      field, before: own(previous.values, field) ?? null, after: own(study.values, field) ?? null,
      change: inputsChanged ? null : change(own(previous.values, field), own(study.values, field)),
    }));
    if (values.length || previous.name !== study.name || inputsChanged) {
      result.changed.push({ id, before_name: previous.name, name: study.name, inputs_available: inputsAvailable, inputs_changed: inputsChanged, values });
    }
  }
  return result;
}

export function compareSnapshots({ before, after } = {}) {
  const firstTime = validate(before, 'before');
  const lastTime = validate(after, 'after');
  for (const field of ['symbol', 'resolution', 'chartType']) {
    if (before.chart[field] !== after.chart[field]) throw new Error('Cannot compare snapshots with different chart ' + field);
  }
  if (lastTime < firstTime) throw new Error('after must not be older than before');
  const unavailable = [];
  const reasons = {};
  let quote = null;
  if (before.quote && after.quote) {
    const first = numeric(before.quote.last ?? before.quote.close);
    const last = numeric(after.quote.last ?? after.quote.close);
    if (first === null || last === null) throw new Error('Snapshot quote prices must be finite numbers');
    const difference = change(first, last);
    const percent = first === 0 || difference === null ? null : difference / Math.abs(first) * 100;
    quote = { before: first, after: last, change: difference, change_pct: percent !== null && Number.isFinite(percent) ? Number(percent.toPrecision(12)) : null };
  } else unavailable.push('quote');

  let ohlcv = null;
  let ohlcvWindow = null;
  if (before.ohlcv && after.ohlcv) {
    const count = (section) => Number.isInteger(section.bar_count) && section.bar_count > 0 ? section.bar_count : null;
    const firstCount = count(before.ohlcv);
    const lastCount = count(after.ohlcv);
    const sameBarCount = firstCount !== null && firstCount === lastCount;
    ohlcvWindow = {
      before: { bar_count: firstCount, period: before.ohlcv.period ?? null },
      after: { bar_count: lastCount, period: after.ohlcv.period ?? null },
      same_bar_count: sameBarCount,
      same_period: before.ohlcv.period != null && after.ohlcv.period != null
        && JSON.stringify(canonical(before.ohlcv.period)) === JSON.stringify(canonical(after.ohlcv.period)),
    };
    ohlcv = metricNames.map((metric) => ({
      metric, before: before.ohlcv[metric] ?? null, after: after.ohlcv[metric] ?? null,
      change: metric === 'close' || sameBarCount ? change(before.ohlcv[metric], after.ohlcv[metric]) : null,
    }));
  } else unavailable.push('ohlcv');

  let indicators = null;
  try {
    const firstStudies = studyMap(before.indicators, 'before');
    const lastStudies = studyMap(after.indicators, 'after');
    if (firstStudies && lastStudies) {
      indicators = indicatorChanges(before, after, firstStudies, lastStudies);
    }
  } catch (error) { reasons.indicators = error.message; }
  if (!indicators) {
    unavailable.push('indicators');
    reasons.indicators ||= 'Indicator values are missing from one or both snapshots';
  }

  if (unavailable.length === 3) throw new Error('No shared data sections are available to compare');

  return {
    success: true, schema_version: 1,
    partial: before.partial || after.partial || unavailable.length > 0
      || (indicators !== null && (!indicators.membership_available || indicators.values_unavailable.some(({ side }) => side !== 'both'))),
    symbol: before.chart.symbol, resolution: before.chart.resolution,
    from: before.captured_at, to: after.captured_at, elapsed_ms: lastTime - firstTime,
    quote, ohlcv, ohlcv_window: ohlcvWindow, indicators, unavailable, reasons,
  };
}
