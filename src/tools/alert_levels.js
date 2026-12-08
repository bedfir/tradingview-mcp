import { z } from 'zod';
import { jsonResult, boolish } from './_format.js';
import { alertsFromLevels } from '../core/alert_levels.js';

export function registerAlertLevelTools(server, { run = alertsFromLevels } = {}) {
  server.tool('alerts_from_levels', 'Turn the horizontal levels drawn by Pine indicators into price alerts: picks the levels closest to the last price, skips levels that already have an alert, and creates "crossing" alerts. Dry run by default (apply=false lists what would be created); apply=true creates alerts in your TradingView account.', {
    study_filter: z.string().min(1).optional().describe('Only use levels from indicators whose name contains this text'),
    max_alerts: z.coerce.number().int().min(1).max(20).optional().describe('Maximum number of alerts (closest levels first); default 6'),
    within_pct: z.coerce.number().gt(0).max(100).optional().describe('Only levels within this percent of the last price'),
    apply: boolish().optional().describe('true = create the alerts; default false = dry run'),
  }, async (options) => {
    try { return jsonResult(await run(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
