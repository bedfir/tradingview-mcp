/** Summarize saved captures without contacting TradingView or modifying input. */
import { validateSnapshot, snapshotNumber, snapshotChange, snapshotStudyMap,
  snapshotMembership, canonicalSnapshotValue } from './snapshot_diff.js';

const same = (left, right) => JSON.stringify(canonicalSnapshotValue(left ?? null)) === JSON.stringify(canonicalSnapshotValue(right ?? null));

export function summarizeSnapshots({ reports, max_series = 100 } = {}) {
  if (!Array.isArray(reports) || reports.length < 2 || reports.length > 100) {
    throw new Error('reports must contain between 2 and 100 snapshots');
  }
  if (!Number.isInteger(max_series) || max_series < 1 || max_series > 500) {
    throw new Error('max_series must be an integer between 1 and 500');
  }
  const entries = reports.map((report, index) => {
    const time = validateSnapshot(report, 'reports[' + index + ']');
    if (typeof report.target?.id !== 'string' || !report.target.id) throw new Error('Each timeline snapshot requires a target ID');
    return { report, time };
  }).sort((a, b) => a.time - b.time);
  const first = entries[0].report;
  for (let i = 0; i < entries.length; i++) {
    const report = entries[i].report;
    for (const field of ['symbol', 'resolution', 'chartType']) {
      if (report.chart[field] !== first.chart[field]) throw new Error('Timeline snapshots have different chart ' + field);
    }
    if (i > 0 && entries[i].time === entries[i - 1].time) throw new Error('Timeline snapshots must have distinct captured_at timestamps');
  }

  const gaps = [];
  const markers = [];
  const samples = entries.map(({ report }) => {
    const captured_at = report.captured_at;
    const last = report.quote ? snapshotNumber(report.quote.last ?? report.quote.close) : null;
    if (last === null) gaps.push({ captured_at, section: 'quote', reason: 'Quote unavailable' });
    let studies = null;
    try { studies = snapshotStudyMap(report.indicators, captured_at); }
    catch (error) { gaps.push({ captured_at, section: 'indicators', reason: error.message }); }
    if (!studies && !gaps.some((gap) => gap.captured_at === captured_at && gap.section === 'indicators')) {
      gaps.push({ captured_at, section: 'indicators', reason: 'Indicator values unavailable' });
    }
    const membership = snapshotMembership(report);
    if (!membership) gaps.push({ captured_at, section: 'membership', reason: 'Chart study membership unavailable' });
    const bar_count = Number.isInteger(report.ohlcv?.bar_count) && report.ohlcv.bar_count > 0 ? report.ohlcv.bar_count : null;
    if (bar_count === null) gaps.push({ captured_at, section: 'ohlcv', reason: 'OHLCV bar count unavailable' });
    return { report, captured_at, last, studies, membership, bar_count };
  });

  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    const captured_at = current.captured_at;
    if (previous.report.target.id !== current.report.target.id) {
      markers.push({ captured_at, type: 'target_changed', before: previous.report.target.id, after: current.report.target.id });
    }
  }

  const contradicted = new Map();
  for (const sample of samples) {
    const targetId = sample.report.target.id;
    if (!contradicted.has(targetId)) contradicted.set(targetId, new Set());
    if (sample.membership) {
      for (const id of sample.studies?.keys() || []) {
        if (!sample.membership.has(id)) contradicted.get(targetId).add(id);
      }
    }
  }
  const lastMembership = new Map();
  const lastBarCount = new Map();
  for (const sample of samples) {
    const target_id = sample.report.target.id;
    const captured_at = sample.captured_at;
    if (sample.bar_count !== null) {
      const previous = lastBarCount.get(target_id);
      if (previous && previous.bar_count !== sample.bar_count) {
        markers.push({ captured_at, before_at: previous.captured_at, target_id,
          type: 'ohlcv_bar_count_changed', before: previous.bar_count, after: sample.bar_count });
      }
      lastBarCount.set(target_id, sample);
    }
    if (!sample.membership) continue;
    const previous = lastMembership.get(target_id);
    lastMembership.set(target_id, sample);
    if (!previous) continue;
    let conflict = false;
    const mark = (present, absent, type) => {
      for (const [id, study] of present.membership) {
        if (absent.membership.has(id)) continue;
        if (absent.studies?.has(id) || contradicted.get(target_id).has(id)) conflict = true;
        else markers.push({ captured_at, before_at: previous.captured_at, target_id, type, id, name: study.name });
      }
    };
    mark(sample, previous, 'indicator_added');
    mark(previous, sample, 'indicator_removed');
    if (conflict) gaps.push({ captured_at, section: 'membership', reason: 'Chart membership contradicts available study values' });
  }

  const observed = new Map();
  for (const sample of samples) {
    const targetId = sample.report.target.id;
    if (!observed.has(targetId)) observed.set(targetId, new Map());
    const ids = observed.get(targetId);
    for (const [id, study] of sample.studies || []) {
      const old = ids.get(id);
      if (old) {
        const context = { captured_at: sample.captured_at, before_at: old.captured_at, target_id: targetId, id };
        if (old.inputs != null && study.inputs != null && !same(old.inputs, study.inputs)) {
          markers.push({ ...context, before_at: old.inputs_at, type: 'indicator_inputs_changed', name: study.name });
        }
        if (old.study.name !== study.name) markers.push({ ...context, type: 'indicator_renamed', before: old.study.name, after: study.name });
      }
      ids.set(id, { study, captured_at: sample.captured_at,
        inputs: study.inputs ?? old?.inputs, inputs_at: study.inputs != null ? sample.captured_at : old?.inputs_at });
    }
  }
  markers.sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));

  const targets = new Map();
  const latestNames = new Map();
  for (const sample of samples) {
    const targetId = sample.report.target.id;
    if (!targets.has(targetId)) targets.set(targetId, new Map());
    if (!latestNames.has(targetId)) latestNames.set(targetId, new Map());
    const ids = targets.get(targetId);
    for (const [id, study] of sample.studies || []) {
      latestNames.get(targetId).set(id, study.name);
      if (!ids.has(id)) ids.set(id, new Map());
      const fields = ids.get(id);
      for (const field of Object.keys(study.values)) fields.set(field, { target_id: targetId, id, name: study.name, field });
    }
  }
  const allSeries = [...targets.values()].flatMap((ids) => [...ids.values()].flatMap((fields) => [...fields.values()]));
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  allSeries.sort((a, b) => compareText(a.target_id, b.target_id) || compareText(a.id, b.id) || compareText(a.field, b.field));
  const indicators = allSeries.slice(0, max_series).map((series) => ({
    ...series, name: latestNames.get(series.target_id).get(series.id),
    points: samples.map((sample) => {
      const targetMatches = sample.report.target.id === series.target_id;
      const study = targetMatches ? sample.studies?.get(series.id) : null;
      const available = Boolean(study && Object.hasOwn(study.values, series.field) && study.values[series.field] != null);
      const value = available ? study.values[series.field] : null;
      return { captured_at: sample.captured_at, available, value, numeric_value: available ? snapshotNumber(value) : null,
        reason: available ? null : !targetMatches ? 'different_target' : !sample.studies ? 'section_unavailable'
          : !study && sample.membership && !sample.membership.has(series.id) && !contradicted.get(series.target_id).has(series.id)
            ? 'not_on_chart' : !study ? 'study_values_unavailable' : 'field_unavailable' };
    }),
  }));
  for (let i = 0; i < samples.length; i++) {
    if (indicators.some(({ points }) => !points[i].available && !['different_target', 'not_on_chart'].includes(points[i].reason))
      && !gaps.some(({ captured_at, section }) => captured_at === samples[i].captured_at && section === 'indicators')) {
      gaps.push({ captured_at: samples[i].captured_at, section: 'indicators', reason: 'Some displayed indicator values are unavailable' });
    }
  }

  gaps.sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));
  const prices = samples.filter(({ last }) => last !== null);
  const anyIndicatorValue = samples.some(({ studies }) => [...(studies?.values() || [])].some(({ values }) => Object.values(values).some((value) => value != null)));
  if (!prices.length && !anyIndicatorValue) throw new Error('No quote or indicator values are available for this timeline');
  let summary = null;
  if (prices.length) {
    const start = prices[0];
    const end = prices[prices.length - 1];
    const difference = prices.length < 2 ? null : snapshotChange(start.last, end.last);
    const percent = difference === null || start.last === 0 ? null : difference / Math.abs(start.last) * 100;
    summary = { sample_count: prices.length, first_at: start.captured_at, last_at: end.captured_at,
      first: start.last, last: end.last, min: Math.min(...prices.map(({ last }) => last)), max: Math.max(...prices.map(({ last }) => last)),
      net_change: difference, change_pct: percent !== null && Number.isFinite(percent) ? Number(percent.toPrecision(12)) : null };
  }
  return {
    success: true, schema_version: 1,
    partial: reports.some(({ partial }) => partial) || gaps.length > 0 || allSeries.length > max_series,
    symbol: first.chart.symbol, resolution: first.chart.resolution, chart_type: first.chart.chartType,
    snapshot_count: samples.length, from: samples[0].captured_at, to: samples[samples.length - 1].captured_at,
    quote: { points: samples.map(({ captured_at, last }) => ({ captured_at, last })), summary },
    indicators, series_total: allSeries.length, series_count: indicators.length, series_truncated: allSeries.length > max_series,
    markers, gaps,
  };
}
