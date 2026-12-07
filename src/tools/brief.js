import { z } from 'zod';
import { jsonResult, boolish } from './_format.js';
import { createBrief } from '../core/brief.js';

export function registerBriefTools(server, { brief = createBrief } = {}) {
  server.tool('chart_brief', 'Multi-symbol brief for session preparation: reads a compact snapshot (last, change over N bars, high/low/range, optional indicator values) for each symbol and ranks them by change. Temporarily switches the active chart through the symbols and always restores the original symbol and timeframe (reported as restored). Does not write files.', {
    symbols: z.array(z.string().min(1)).min(1).max(12).describe('Symbols to read, 1 to 12 (e.g. ["ES1!", "NQ1!", "MES1!"])'),
    timeframe: z.string().min(1).optional().describe('Timeframe to read every symbol at (e.g. "D", "60"); default: the current timeframe'),
    count: z.coerce.number().int().min(1).max(500).optional().describe('Bars used for the change/range summary (default 20, max 500)'),
    include_indicators: boolish().optional().describe('Include current indicator values for each symbol (default false)'),
    settle_ms: z.coerce.number().int().min(0).max(10000).optional().describe('Extra wait in ms after each symbol loads, so indicators finish (default 1000)'),
  }, async (options) => {
    try { return jsonResult(await brief(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}