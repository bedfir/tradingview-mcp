import { z } from 'zod';
import { jsonResult } from './_format.js';
import { compareRangeArchives } from '../core/range_compare.js';

export function registerRangeCompareTools(server) {
  server.tool('range_archive_compare', 'Compare two saved version-1 range_report archives offline, requiring matching symbol and resolution. Returns after-minus-before recorded metric differences, period/coverage context and limited breakout observations. Never reads files or connects to TradingView. Combined input limit 10 MiB.', {
    before: z.object({}).passthrough().describe('First complete range_report archive envelope: schema_version, kind, archived_at and report'),
    after: z.object({}).passthrough().describe('Second complete range_report archive envelope; input order defines subtraction direction, not archival timestamps'),
  }, async options => {
    try { return jsonResult(await compareRangeArchives(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
