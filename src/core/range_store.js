/** Explicit range-report archives. Pure local I/O; no chart or connection imports. */
import { prepareJsonOutput, readJsonFile, saveJsonExclusive } from './_json_store.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const canonicalTime = value => {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value;
};

function validateReport(report) {
  if (!report || Array.isArray(report) || report.success !== true || !nonempty(report.entity_id)) {
    throw new Error('Only a successful range report with an entity_id can be archived');
  }
  if (!nonempty(report.symbol) || !nonempty(report.resolution)) {
    throw new Error('Range report has no chart symbol or timeframe (the chart did not provide them), so it cannot be archived');
  }
  const period = report.period;
  const zone = report.zone;
  if (!period || !finite(period.from) || !finite(period.to) || period.from > period.to
    || !Number.isInteger(period.bars) || period.bars < 1
    || !canonicalTime(period.from_iso) || !canonicalTime(period.to_iso)
    || Date.parse(period.from_iso) !== period.from * 1000 || Date.parse(period.to_iso) !== period.to * 1000
    || !zone || !['top', 'bottom', 'height'].every(key => finite(zone[key])) || zone.top < zone.bottom || zone.height < 0) {
    throw new Error('Range report has invalid period or zone');
  }
  const window = report.research_window;
  if (!window || window.from_date !== period.from_iso.slice(0, 10) || window.to_date !== period.to_iso.slice(0, 10)) {
    throw new Error('Range report has an invalid research_window (it must match the period dates)');
  }
  const measured = report.measured;
  if (!measured || !['open', 'close', 'high', 'low', 'range', 'change', 'total_volume', 'avg_volume'].every(key => finite(measured[key]))
    || !(measured.change_pct === null || finite(measured.change_pct))
    || !['up', 'down', 'flat'].includes(measured.direction)
    || !['closes_inside_zone', 'closes_above_zone', 'closes_below_zone'].every(key => Number.isInteger(measured[key]) && measured[key] >= 0)) {
    throw new Error('Range report has invalid measured statistics');
  }
  const coverage = report.coverage;
  if (!coverage || typeof coverage.range_starts_before_loaded_history !== 'boolean' || typeof coverage.bars_truncated !== 'boolean'
    || !(coverage.loaded_history_starts === null || canonicalTime(coverage.loaded_history_starts))
    || !Number.isInteger(report.bars_checked_after) || report.bars_checked_after < 0) {
    throw new Error('Range report has invalid coverage metadata');
  }
  const breakout = report.breakout;
  if (breakout !== null && (!breakout || !['above', 'below'].includes(breakout.direction)
    || !finite(breakout.time) || !finite(breakout.close) || !canonicalTime(breakout.time_iso)
    || Date.parse(breakout.time_iso) !== breakout.time * 1000
    || !Number.isInteger(breakout.bars_after_range) || breakout.bars_after_range < 1)) {
    throw new Error('Range report has invalid breakout metadata');
  }
}

function validateArchive(archive) {
  if (!archive || Array.isArray(archive) || archive.kind !== 'range_report' || archive.schema_version !== 1
    || !canonicalTime(archive.archived_at)) {
    throw new Error('Expected a schema-version-1 range_report archive with a UTC archived_at timestamp');
  }
  validateReport(archive.report);
  return archive;
}

export function prepareRangeOutput(output) {
  return prepareJsonOutput(output, 'Range archive');
}

export function saveRangeReport({ report, output, _deps } = {}) {
  validateReport(report);
  const archive = {
    schema_version: 1, kind: 'range_report',
    archived_at: (_deps?.now || (() => new Date()))().toISOString(),
    report,
  };
  validateArchive(archive);
  return { ...saveJsonExclusive({ value: archive, output, kind: 'Range archive', tag: 'range', _deps }),
    archived_at: archive.archived_at };
}

export function readRangeArchive(path) {
  return validateArchive(readJsonFile(path, 'Range archive'));
}
