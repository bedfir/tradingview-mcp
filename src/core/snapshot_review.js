/** Review saved snapshots across instruments. Pure offline analysis; no connection imports. */
import { Buffer } from 'node:buffer';
import { validateSnapshot, snapshotNumber, snapshotChange } from './snapshot_diff.js';

export const MAX_REVIEW_REPORTS = 100;
export const MAX_REVIEW_BYTES = 10 * 1024 * 1024;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function reviewSnapshots({ reports } = {}) {
  if (!Array.isArray(reports) || reports.length < 1 || reports.length > MAX_REVIEW_REPORTS) {
    throw new Error('reports must contain between 1 and ' + MAX_REVIEW_REPORTS + ' snapshots');
  }
  let json;
  try { json = JSON.stringify(reports); }
  catch { throw new Error('reports must be JSON serializable'); }
  if (Buffer.byteLength(json, 'utf8') > MAX_REVIEW_BYTES) throw new Error('Review input exceeds the 10 MiB limit');

  const buckets = new Map();
  const times = [];
  reports.forEach((report, index) => {
    let time;
    let chart;
    try {
      time = validateSnapshot(report, 'reports[' + index + ']');
      chart = report.chart;
      if (!Number.isSafeInteger(chart.chartType) || chart.chartType < 0) {
        throw new Error('reports[' + index + '] chartType must be a non-negative integer');
      }
    } catch (error) {
      error.reportIndices = [index];
      throw error;
    }
    const key = JSON.stringify([chart.symbol, chart.resolution, chart.chartType]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ report, time, index });
    times.push(time);
  });

  const groups = [...buckets.values()].map(entries => {
    entries.sort((a, b) => a.time - b.time);
    const first = entries[0].report;
    const last = entries[entries.length - 1].report;
    const samples = [];
    const gaps = [];
    for (let i = 0; i < entries.length; i++) {
      const { report, time } = entries[i];
      if (i > 0 && time === entries[i - 1].time) {
        const indices = [entries[i - 1].index, entries[i].index];
        const error = new Error('Duplicate captured_at timestamp for ' + first.chart.symbol
          + ' (' + first.chart.resolution + ', type ' + first.chart.chartType + '): reports[' + indices[0] + '] and reports[' + indices[1] + ']');
        error.reportIndices = indices;
        throw error;
      }
      const price = report.quote ? snapshotNumber(report.quote.last ?? report.quote.close) : null;
      if (price === null) {
        gaps.push({ captured_at: report.captured_at, section: 'quote',
          reason: typeof report.errors?.quote === 'string' ? report.errors.quote : 'Quote unavailable' });
      } else samples.push({ captured_at: report.captured_at, last: price });
    }
    const start = samples[0];
    const end = samples[samples.length - 1];
    const difference = samples.length < 2 ? null : snapshotChange(start.last, end.last);
    const rawPercent = difference === null || start.last === 0 ? null : difference / Math.abs(start.last) * 100;
    const percent = rawPercent !== null && Number.isFinite(rawPercent) ? Number(rawPercent.toPrecision(12)) : null;
    const comparisonAvailable = difference !== null;
    const arithmeticGap = samples.length >= 2 && (difference === null || (start.last !== 0 && percent === null));
    if (arithmeticGap) gaps.push({ captured_at: end.captured_at, section: 'quote_change', reason: 'Price change exceeds finite numeric range' });
    return {
      symbol: first.chart.symbol, resolution: first.chart.resolution, chart_type: first.chart.chartType,
      snapshot_count: entries.length, from: first.captured_at, to: last.captured_at,
      comparison_available: comparisonAvailable,
      partial: entries.some(({ report }) => report.partial) || gaps.length > 0,
      coverage: {
        quote_samples: samples.length, missing_quotes: entries.length - samples.length,
        first_quote_at: start?.captured_at ?? null, last_quote_at: end?.captured_at ?? null,
        full_window: Boolean(start && start.captured_at === first.captured_at && end.captured_at === last.captured_at),
      },
      quote: {
        first: start?.last ?? null, last: end?.last ?? null,
        min: samples.length ? Math.min(...samples.map(sample => sample.last)) : null,
        max: samples.length ? Math.max(...samples.map(sample => sample.last)) : null,
        net_change: difference, change_pct: percent,
        change_pct_unavailable_reason: samples.length < 2 ? 'At least two quote samples are required'
          : start.last === 0 ? 'First available quote is zero'
            : percent === null ? 'Price change exceeds finite numeric range' : null,
      },
      points: entries.map(({ report }) => ({ captured_at: report.captured_at,
        last: report.quote ? snapshotNumber(report.quote.last ?? report.quote.close) : null })),
      gaps,
    };
  }).sort((a, b) => compare(a.symbol, b.symbol) || compare(a.resolution, b.resolution) || a.chart_type - b.chart_type);

  const compared = groups.filter(group => group.comparison_available).length;
  return {
    success: true, schema_version: 1, partial: groups.some(group => group.partial),
    snapshot_count: reports.length, group_count: groups.length,
    comparison_count: compared, uncompared_count: groups.length - compared,
    from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString(),
    groups,
  };
}
