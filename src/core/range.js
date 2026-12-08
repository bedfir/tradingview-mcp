/**
 * Range report: reads a range drawn on the chart (rectangle, date range, price range,
 * date and price range) and measures what price did inside it (and right after it). Read-only: it never changes the chart.
 */
import { evaluate as _evaluate, KNOWN_PATHS } from '../connection.js';
import { listDrawings as _listDrawings, getProperties as _getProperties } from './drawing.js';
import { getState as _getState } from './chart.js';

export { saveRangeReport, readRangeArchive } from './range_store.js';
export { compareRangeArchives } from './range_compare.js';

const BARS_PATH = KNOWN_PATHS.mainSeriesBars;
const RANGE_SHAPE = /rect|(date|price)(?:[_ ]?and[_ ]?price)?[_ ]?range/i;
const MAX_INSIDE_BARS = 5000;
const MAX_AFTER_BARS = 200;

const round = (v) => (v == null ? null : Math.round(v * 1e8) / 1e8);
const iso = (t) => new Date(t * 1000).toISOString();

function readBarsScript(from, to) {
  return `
    (function() {
      var bars = ${BARS_PATH};
      if (!bars || typeof bars.lastIndex !== 'function') return null;
      var first = bars.firstIndex(), last = bars.lastIndex();
      var inside = [], after = [], insideTruncated = false, firstTime = null, lastTime = null;
      for (var i = first; i <= last; i++) {
        var v = bars.valueAt(i);
        if (!v) continue;
        if (firstTime === null) firstTime = v[0];
        lastTime = v[0];
        if (v[0] >= ${from} && v[0] <= ${to}) {
          if (inside.length < ${MAX_INSIDE_BARS}) inside.push([v[0], v[1], v[2], v[3], v[4], v[5] || 0]);
          else insideTruncated = true;
        } else if (v[0] > ${to} && after.length < ${MAX_AFTER_BARS}) {
          after.push([v[0], v[1], v[2], v[3], v[4], v[5] || 0]);
        }
      }
      return { first_time: firstTime, last_time: lastTime, inside: inside, after: after, inside_truncated: insideTruncated };
    })()
  `;
}

export async function getRangeReport({ entity_id, _deps } = {}) {
  const deps = {
    evaluate: _evaluate, listDrawings: _listDrawings, getProperties: _getProperties, getState: _getState, ..._deps,
  };
  if (entity_id !== undefined && (typeof entity_id !== 'string' || entity_id.trim() === '')) {
    throw new Error('entity_id must be a non-empty string');
  }

  const listed = await deps.listDrawings();
  const ranges = (listed.shapes || []).filter((shape) => RANGE_SHAPE.test(shape.name || ''));
  let id = entity_id?.trim();
  if (id) {
    const match = (listed.shapes || []).find((shape) => shape.id === id);
    if (!match) throw new Error('Drawing not found: ' + id);
    if (!RANGE_SHAPE.test(match.name || '')) throw new Error('Drawing ' + id + ' is a ' + match.name + ', not a range drawing (rectangle, date range, price range or date and price range)');
  } else {
    if (ranges.length === 0) throw new Error('No range drawing found on the chart. Draw a Rectangle or a Date and Price Range around the range (or use draw_shape with a rectangle).');
    id = ranges[ranges.length - 1].id;
  }

  const props = await deps.getProperties({ entity_id: id });
  const points = props.points || [];
  if (points.length < 2) throw new Error('Range drawing ' + id + ' does not have two corner points');
  const times = points.map((p) => Number(p.time));
  const prices = points.map((p) => Number(p.price));
  if ([...times, ...prices].some((n) => !Number.isFinite(n))) throw new Error('Range drawing ' + id + ' has invalid corner points');
  const from = Math.min(...times), to = Math.max(...times);
  const bottom = Math.min(...prices), top = Math.max(...prices);

  const state = await deps.getState();
  const data = await deps.evaluate(readBarsScript(from, to));
  if (!data) throw new Error('Could not read bars from the chart. It may still be loading.');
  const inside = data.inside || [];
  if (inside.length === 0) {
    throw new Error('No bars found inside the range (' + iso(from) + ' to ' + iso(to) + '). It may be outside the loaded history; scroll the chart to it first.');
  }

  const opens = inside[0][1], closeLast = inside[inside.length - 1][4];
  const highs = inside.map((b) => b[2]), lows = inside.map((b) => b[3]), volumes = inside.map((b) => b[5]);
  const high = Math.max(...highs), low = Math.min(...lows);
  const change = closeLast - opens;
  const totalVolume = volumes.reduce((a, b) => a + b, 0);
  const closes = inside.map((b) => b[4]);

  let breakout = null;
  for (let i = 0; i < (data.after || []).length; i++) {
    const bar = data.after[i];
    if (bar[4] > top || bar[4] < bottom) {
      breakout = { direction: bar[4] > top ? 'above' : 'below', time: bar[0], time_iso: iso(bar[0]), close: bar[4], bars_after_range: i + 1 };
      break;
    }
  }

  return {
    success: true,
    entity_id: id,
    tool: (listed.shapes || []).find((shape) => shape.id === id)?.name ?? null,
    other_ranges: ranges.map((s) => s.id).filter((other) => other !== id),
    symbol: state?.symbol ?? null,
    resolution: state?.resolution ?? null,
    period: {
      from, to, from_iso: iso(from), to_iso: iso(to),
      calendar_days: Math.round(((to - from) / 86400) * 100) / 100,
      bars: inside.length,
    },
    research_window: { from_date: iso(from).slice(0, 10), to_date: iso(to).slice(0, 10) },
    zone: { top: round(top), bottom: round(bottom), height: round(top - bottom) },
    measured: {
      open: round(opens), close: round(closeLast), high: round(high), low: round(low), range: round(high - low),
      change: round(change),
      change_pct: opens ? Math.round((change / opens) * 10000) / 100 : null,
      direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
      total_volume: Math.round(totalVolume),
      avg_volume: Math.round(totalVolume / inside.length),
      closes_inside_zone: closes.filter((c) => c >= bottom && c <= top).length,
      closes_above_zone: closes.filter((c) => c > top).length,
      closes_below_zone: closes.filter((c) => c < bottom).length,
    },
    breakout,
    bars_checked_after: (data.after || []).length,
    coverage: {
      loaded_history_starts: data.first_time ? iso(data.first_time) : null,
      range_starts_before_loaded_history: data.first_time != null && from < data.first_time,
      bars_truncated: data.inside_truncated === true,
    },
  };
}
