/** Compare recorded range metrics without file, chart or connection access. */
import { Buffer } from 'node:buffer';
import { validateRangeArchive } from './_range_archive_schema.js';

export const MAX_RANGE_COMPARE_BYTES = 10 * 1024 * 1024;
const measuredFields = ['open', 'close', 'high', 'low', 'range', 'change', 'total_volume', 'avg_volume',
  'closes_inside_zone', 'closes_above_zone', 'closes_below_zone'];
const pick = (object, keys) => Object.fromEntries(keys.map(key => [key, object[key]]));

export function compareRangeArchives({ before, after } = {}) {
  let json;
  try { json = JSON.stringify({ before, after }); }
  catch { throw new Error('Range comparison inputs must be JSON serializable'); }
  if (Buffer.byteLength(json, 'utf8') > MAX_RANGE_COMPARE_BYTES) throw new Error('Range comparison input exceeds the combined 10 MiB limit');
  for (const [label, archive] of [['before', before], ['after', after]]) {
    try { validateRangeArchive(archive); }
    catch (error) { throw new Error(label + ': ' + error.message, { cause: error }); }
  }
  const first = before.report, last = after.report;
  for (const field of ['symbol', 'resolution']) {
    if (first[field] !== last[field]) throw new Error('Cannot compare range archives with different ' + field);
  }
  const gaps = [];
  for (const [side, report] of [['before', first], ['after', last]]) {
    if (report.coverage.range_starts_before_loaded_history) gaps.push({ side, field: 'coverage', reason: 'Range starts before loaded history' });
    if (report.coverage.bars_truncated) gaps.push({ side, field: 'coverage', reason: 'Inside-range bars were truncated' });
    if (report.coverage.loaded_history_starts === null) gaps.push({ side, field: 'coverage', reason: 'Loaded-history start is unknown' });
  }
  const delta = (left, right, field, nullable = false) => {
    if (nullable && (left === null || right === null)) {
      return { before: left, after: right, change: null, available: false, unavailable_reason: 'A recorded percentage is unavailable' };
    }
    const difference = right - left;
    if (!Number.isFinite(difference)) {
      const reason = 'Difference exceeds finite numeric range';
      gaps.push({ side: 'comparison', field, reason });
      return { before: left, after: right, change: null, available: false, unavailable_reason: reason };
    }
    return { before: left, after: right, change: Number.isInteger(difference) ? difference : Number(difference.toPrecision(12)), available: true, unavailable_reason: null };
  };
  const duration = report => report.period.to - report.period.from;
  const zone = Object.fromEntries(['top', 'bottom', 'height'].map(key =>
    [key, delta(first.zone[key], last.zone[key], 'zone.' + key)]));
  const measured = Object.fromEntries(measuredFields.map(key =>
    [key, delta(first.measured[key], last.measured[key], 'measured.' + key)]));
  const percentage = delta(first.measured.change_pct, last.measured.change_pct, 'change_pct_points', true);
  const durationDelta = delta(duration(first), duration(last), 'duration_seconds');
  const barDelta = delta(first.period.bars, last.period.bars, 'bars');
  const observation = report => ({
    observed: report.breakout !== null, bars_checked_after: report.bars_checked_after,
    details: report.breakout === null ? null : pick(report.breakout, ['direction', 'time', 'time_iso', 'close', 'bars_after_range']),
    unavailable_reason: report.breakout !== null ? null : report.bars_checked_after === 0
      ? 'No post-range bars were checked' : 'No breakout observed in the checked bars',
  });
  const bothObserved = first.breakout !== null && last.breakout !== null;
  const context = archive => ({
    archived_at: archive.archived_at, entity_id: archive.report.entity_id,
    period: pick(archive.report.period, ['from', 'to', 'from_iso', 'to_iso', 'bars']),
    coverage: pick(archive.report.coverage, ['loaded_history_starts', 'range_starts_before_loaded_history', 'bars_truncated']),
  });
  return {
    success: true, schema_version: 1, partial: gaps.length > 0,
    symbol: first.symbol, resolution: first.resolution,
    before: context(before), after: context(after),
    comparability: {
      same_period: first.period.from === last.period.from && first.period.to === last.period.to,
      starts_in_chronological_order: last.period.from >= first.period.from,
      same_bar_count: first.period.bars === last.period.bars,
      same_duration: duration(first) === duration(last),
      same_zone_bounds: first.zone.top === last.zone.top && first.zone.bottom === last.zone.bottom,
      overlap_seconds: Math.max(0, Math.min(first.period.to, last.period.to) - Math.max(first.period.from, last.period.from)),
    },
    metrics: { duration_seconds: durationDelta, bars: barDelta, zone, measured, change_pct_points: percentage },
    breakout: {
      before: observation(first), after: observation(last),
      comparison_available: bothObserved,
      direction_changed: bothObserved ? first.breakout.direction !== last.breakout.direction : null,
      unavailable_reason: bothObserved ? null : 'Both archives need an observed breakout to compare directions',
    },
    gaps,
  };
}
