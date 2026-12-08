/** Offline Markdown session report built from saved snapshots and range archives. No connection imports. */
import { Buffer } from 'node:buffer';
import { reviewSnapshots } from './snapshot_review.js';
import { validateRangeArchive } from './_range_archive_schema.js';
import { saveJsonExclusive, prepareJsonOutput } from './_json_store.js';

export const MAX_SESSION_INPUTS = 100;
export const MAX_SESSION_BYTES = 10 * 1024 * 1024;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/** Make untrusted text safe for one Markdown table cell or line. */
export function md(value) {
  return String(value).replace(/[\r\n\t]+/g, ' ').replace(/[\\`*_{}\[\]<>()#+!|~&]/g, ch => '\\' + ch).trim();
}
const num = value => value === null || value === undefined ? 'unavailable' : String(value);
const pct = value => value === null || value === undefined ? 'unavailable' : value + '%';

export function classifySessionInput(value) {
  if (value && !Array.isArray(value) && value.kind === 'range_report') return 'range_archive';
  if (value && !Array.isArray(value) && value.chart && typeof value.captured_at === 'string') return 'snapshot';
  return null;
}

export function buildSessionReport({ inputs, title = 'Trading session report', generated_at } = {}) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_SESSION_INPUTS) {
    throw new Error('inputs must contain between 1 and ' + MAX_SESSION_INPUTS + ' files');
  }
  if (typeof title !== 'string' || !title.trim() || title.length > 200) throw new Error('title must be 1 to 200 characters');
  if (generated_at !== undefined) {
    const time = typeof generated_at === 'string' ? Date.parse(generated_at) : NaN;
    if (!Number.isFinite(time) || new Date(time).toISOString() !== generated_at) throw new Error('generated_at must be a canonical UTC ISO timestamp');
  }
  let json;
  try { json = JSON.stringify(inputs); } catch { throw new Error('inputs must be JSON serializable'); }
  if (Buffer.byteLength(json, 'utf8') > MAX_SESSION_BYTES) throw new Error('Session inputs exceed the 10 MiB limit');

  const snapshots = [];
  const archives = [];
  inputs.forEach((input, index) => {
    const name = typeof input?.name === 'string' ? input.name : 'input ' + (index + 1);
    const kind = classifySessionInput(input?.value);
    if (!kind) throw new Error(name + ': not a snapshot or a range archive');
    if (kind === 'snapshot') snapshots.push({ name, report: input.value });
    else {
      try { validateRangeArchive(input.value); }
      catch (error) { throw new Error(name + ': ' + error.message, { cause: error }); }
      archives.push({ name, archive: input.value });
    }
  });

  let review = null;
  if (snapshots.length) {
    try { review = reviewSnapshots({ reports: snapshots.map(entry => entry.report) }); }
    catch (error) {
      if (Array.isArray(error.reportIndices)) {
        error.message += ' (files: ' + error.reportIndices.map(i => snapshots[i]?.name).filter(Boolean).join(', ') + ')';
      }
      throw error;
    }
  }

  const sections = new Map();
  const section = (symbol, resolution) => {
    const key = JSON.stringify([symbol, resolution]);
    if (!sections.has(key)) sections.set(key, { symbol, resolution, groups: [], ranges: [] });
    return sections.get(key);
  };
  for (const group of review?.groups ?? []) section(group.symbol, group.resolution).groups.push(group);
  for (const entry of archives) {
    section(entry.archive.report.symbol, entry.archive.report.resolution).ranges.push(entry);
  }
  const ordered = [...sections.values()].sort((a, b) => compare(a.symbol, b.symbol) || compare(a.resolution, b.resolution));

  const out = [];
  const limits = [];
  out.push('# ' + md(title), '');
  if (generated_at) out.push('Generated at ' + generated_at + '.', '');
  out.push('## Inputs', '',
    '- Snapshots: ' + snapshots.length, '- Range archives: ' + archives.length,
    '- Instrument / timeframe sections: ' + ordered.length, '', 'Files:', '');
  for (const entry of [...snapshots, ...archives.map(a => ({ name: a.name }))]) out.push('- ' + md(entry.name));
  out.push('');

  for (const sec of ordered) {
    out.push('## ' + md(sec.symbol) + ' (timeframe ' + md(sec.resolution) + ')', '');
    for (const group of sec.groups) {
      const label = md(sec.symbol) + ' ' + md(sec.resolution) + ' chart type ' + group.chart_type;
      out.push('### Snapshots, chart type ' + group.chart_type, '',
        '- Window: ' + group.from + ' to ' + group.to + ' (' + group.snapshot_count + ' captures)',
        '- Quote samples: ' + group.coverage.quote_samples + ', missing: ' + group.coverage.missing_quotes,
        '- First / last quote: ' + num(group.quote.first) + ' / ' + num(group.quote.last),
        '- Min / max quote: ' + num(group.quote.min) + ' / ' + num(group.quote.max),
        '- Net change: ' + num(group.quote.net_change) + ' (' + pct(group.quote.change_pct) + ')');
      if (group.quote.change_pct_unavailable_reason) out.push('- Percent change unavailable: ' + md(group.quote.change_pct_unavailable_reason));
      // Latest capture of this group that carries an OHLCV summary.
      const latest = snapshots.filter(({ report }) => report.chart.symbol === group.symbol && report.chart.resolution === group.resolution
        && report.chart.chartType === group.chart_type && report.ohlcv?.success === true)
        .sort((a, b) => compare(a.report.captured_at, b.report.captured_at)).pop();
      if (latest) {
        const o = latest.report.ohlcv;
        out.push('- OHLCV summary (' + o.bar_count + ' bars, capture ' + latest.report.captured_at + '): open ' + num(o.open) + ', close ' + num(o.close)
          + ', high ' + num(o.high) + ', low ' + num(o.low) + ', change ' + num(o.change) + ' (' + md(num(o.change_pct)) + ')');
      }
      out.push('');
      if (!group.comparison_available) limits.push(label + ': fewer than two quote samples, so no change over time is available.');
      if (!group.coverage.full_window) limits.push(label + ': quotes do not cover the whole capture window.');
      for (const gap of group.gaps) limits.push(label + ': ' + md(gap.section) + ' gap at ' + gap.captured_at + ' (' + md(gap.reason) + ').');
    }
    const ranges = sec.ranges.slice().sort((a, b) => a.archive.report.period.from - b.archive.report.period.from);
    if (ranges.length) {
      out.push('### Ranges', '',
        '| Period (UTC) | Zone bottom | Zone top | Low | High | Range | Change | Closes in / above / below |',
        '|---|---|---|---|---|---|---|---|');
      for (const { archive } of ranges) {
        const r = archive.report;
        out.push('| ' + r.period.from_iso + ' to ' + r.period.to_iso + ' | ' + r.zone.bottom + ' | ' + r.zone.top
          + ' | ' + r.measured.low + ' | ' + r.measured.high + ' | ' + r.measured.range + ' | ' + r.measured.change
          + ' (' + pct(r.measured.change_pct) + ') | ' + r.measured.closes_inside_zone + ' / ' + r.measured.closes_above_zone
          + ' / ' + r.measured.closes_below_zone + ' |');
      }
      out.push('');
      for (const { name, archive } of ranges) {
        const r = archive.report;
        const label = md(sec.symbol) + ' ' + md(sec.resolution) + ' range ' + r.period.from_iso;
        out.push('- ' + md(name) + ': ' + (r.breakout
          ? 'first close outside the zone after the range: ' + r.breakout.direction + ' at ' + r.breakout.time_iso + ' (close ' + r.breakout.close + ')'
          : r.bars_checked_after === 0 ? 'no bars after the range were checked' : 'no close outside the zone in the ' + r.bars_checked_after + ' checked bars'));
        if (r.coverage.range_starts_before_loaded_history) limits.push(label + ': range starts before the loaded history.');
        if (r.coverage.bars_truncated) limits.push(label + ': inside-range bars were truncated.');
        if (r.coverage.loaded_history_starts === null) limits.push(label + ': loaded-history start is unknown.');
        if (r.bars_checked_after === 0) limits.push(label + ': no post-range bars were checked, so breakout is not observed.');
      }
      out.push('');
    }
  }

  out.push('## Gaps and limits', '');
  if (limits.length) for (const line of limits) out.push('- ' + line);
  else out.push('- None recorded in the supplied files.');
  out.push('', 'Figures are copied from saved files. Events that coincide in time with a price move are not shown to be its cause.', '');
  const text = out.join('\n');
  if (Buffer.byteLength(text, 'utf8') > MAX_SESSION_BYTES) throw new Error('Session report exceeds the 10 MiB limit');
  return { success: true, snapshot_count: snapshots.length, range_archive_count: archives.length,
    section_count: ordered.length, gap_count: limits.length, markdown: text };
}

export function prepareSessionOutput(output) {
  return prepareJsonOutput(output, 'Session report');
}

export function saveSessionReport({ markdown, output, _deps } = {}) {
  if (typeof markdown !== 'string' || !markdown) throw new Error('markdown must be a nonempty string');
  return saveJsonExclusive({ text: markdown, output, kind: 'Session report', tag: 'session', _deps });
}
