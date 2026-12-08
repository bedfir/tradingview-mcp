/** MCP tool effects by maximum capability, not by the default arguments.
 * UI/code evaluation and ambiguous persistent writes are never read.
 * Strategy reads and watchlist_get may open panels; Pine getters open the editor.
 * quote_get may switch symbols; screenshots may invoke the application UI.
 * Account-write also covers persistent local administration (launch/update).
 * chart_snapshot remains read only with its enforced active-pane restriction.
 */
export const TOOL_CLASSIFICATIONS = Object.freeze({
  alert_create: 'account-write',
  alert_delete: 'account-write',
  alert_list: 'read',
  alerts_from_levels: 'account-write',
  batch_run: 'chart-write',
  capture_screenshot: 'chart-write',
  chart_brief: 'chart-write',
  chart_get_state: 'read',
  chart_get_visible_range: 'read',
  chart_manage_indicator: 'chart-write',
  chart_scroll_to_date: 'chart-write',
  chart_set_symbol: 'chart-write',
  chart_set_timeframe: 'chart-write',
  chart_set_type: 'chart-write',
  chart_set_visible_range: 'chart-write',
  chart_snapshot: 'read',
  chart_snapshot_diff: 'read',
  chart_snapshot_review: 'read',
  chart_snapshot_timeline: 'read',
  data_get_equity: 'chart-write',
  data_get_indicator: 'read',
  data_get_ohlcv: 'read',
  data_get_pine_boxes: 'read',
  data_get_pine_labels: 'read',
  data_get_pine_lines: 'read',
  data_get_pine_tables: 'read',
  data_get_strategy_results: 'chart-write',
  data_get_study_values: 'read',
  data_get_trades: 'chart-write',
  depth_get: 'read',
  draw_clear: 'chart-write',
  draw_get_properties: 'read',
  draw_list: 'read',
  draw_remove_one: 'chart-write',
  draw_shape: 'chart-write',
  indicator_add: 'chart-write',
  indicator_search: 'chart-write',
  indicator_set_inputs: 'chart-write',
  indicator_toggle_visibility: 'chart-write',
  layout_clone: 'account-write',
  layout_favorite: 'account-write',
  layout_list: 'read',
  layout_new: 'account-write',
  layout_rename: 'account-write',
  layout_switch: 'chart-write',
  pane_focus: 'chart-write',
  pane_list: 'read',
  pane_set_layout: 'chart-write',
  pane_set_symbol: 'chart-write',
  pine_analyze: 'read',
  pine_check: 'read',
  pine_compile: 'account-write',
  pine_get_console: 'chart-write',
  pine_get_errors: 'chart-write',
  pine_get_source: 'chart-write',
  pine_list_scripts: 'read',
  pine_new: 'account-write',
  pine_open: 'chart-write',
  pine_save: 'account-write',
  pine_set_source: 'chart-write',
  pine_smart_compile: 'account-write',
  quote_get: 'chart-write',
  range_archive_compare: 'read',
  range_report: 'read',
  replay_autoplay: 'chart-write',
  replay_start: 'chart-write',
  replay_status: 'read',
  replay_step: 'chart-write',
  replay_stop: 'chart-write',
  replay_trade: 'account-write',
  symbol_info: 'read',
  symbol_search: 'read',
  tab_close: 'chart-write',
  tab_list: 'read',
  tab_new: 'chart-write',
  tab_switch: 'chart-write',
  tv_discover: 'read',
  tv_health_check: 'read',
  tv_launch: 'account-write',
  tv_ui_state: 'read',
  tv_update: 'account-write',
  ui_click: 'account-write',
  ui_evaluate: 'account-write',
  ui_find_element: 'read',
  ui_fullscreen: 'chart-write',
  ui_hover: 'chart-write',
  ui_keyboard: 'account-write',
  ui_mouse_click: 'account-write',
  ui_open_panel: 'chart-write',
  ui_scroll: 'chart-write',
  ui_type_text: 'account-write',
  watchlist_add: 'account-write',
  watchlist_add_bulk: 'account-write',
  watchlist_get: 'chart-write',
  watchlist_remove: 'account-write',
});

export function resolveToolProfile(env = process.env) {
  const profile = env.TV_MCP_PROFILE || 'write';
  if (!['read', 'write'].includes(profile)) throw new Error('TV_MCP_PROFILE must be read or write');
  return profile;
}

export const READ_TOOL_NAMES = Object.freeze(Object.keys(TOOL_CLASSIFICATIONS).filter(name => TOOL_CLASSIFICATIONS[name] === 'read'));

export const READ_PROFILE_INSTRUCTIONS = [
  'Read profile: only registered read-only tools are available. No chart switching, UI mutation, arbitrary evaluation, account writes, launch or update.',
  'Start with chart_get_state. Use chart_snapshot to read the current quote without a symbol override; quote_get is intentionally unavailable because it can switch symbols.',
  'Multi-pane layouts: chart_get_state, data_get_study_values, data_get_ohlcv and chart_snapshot read only the active pane. Do not describe their results as covering the whole layout. chart_snapshot panes="all" is disabled in this profile because it temporarily moves pane focus.',
  'Use data_get_ohlcv with summary=true and a bounded count. Prefer study_filter for Pine graphics.',
  'pine_analyze runs locally. pine_check sends the complete supplied Pine source to TradingView\'s remote compilation service; obtain user authorization before sending private code. Read-only does not mean offline or private.',
  'range_report measures an existing drawing. Snapshot comparisons/reviews/timelines and range_archive_compare accept saved report objects and work offline.',
  'Do not infer missing values or unseen breakout observations. A read tool can still return sensitive information or use a remote read service; this profile is not a data-loss or filesystem sandbox.',
].join('\n');

export function createProfiledRegistrar(server, profile = resolveToolProfile()) {
  if (!['read', 'write'].includes(profile)) throw new Error('TV_MCP_PROFILE must be read or write');
  const seen = new Set();
  return Object.freeze({
    tool(name, ...args) {
      if (!Object.hasOwn(TOOL_CLASSIFICATIONS, name)) throw new Error('Unclassified MCP tool: ' + name);
      if (seen.has(name)) throw new Error('Duplicate MCP tool: ' + name);
      seen.add(name);
      if (profile === 'read' && TOOL_CLASSIFICATIONS[name] !== 'read') return undefined;
      if (profile === 'read') {
        let [description, schema, handler] = args;
        if (name === 'chart_snapshot') {
          description = 'Read context, quote, OHLCV summary and indicators from the active pane only. In the read profile, panes="all" is disabled because it temporarily moves pane focus. Optional section failures are reported as partial results.';
          schema = { ...schema, panes: schema.panes.unwrap().exclude(['all']).optional()
            .describe('Only "active" (default) is allowed in the read profile; other panes are not read') };
          const snapshotHandler = handler;
          handler = (options, ...extra) => {
            if (options?.panes === 'all') return {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify({ success: false,
                error: 'chart_snapshot panes="all" is unavailable in the read profile because it moves pane focus' }) }],
            };
            return snapshotHandler(options, ...extra);
          };
        }
        return server.tool(name, description, schema, { readOnlyHint: true }, handler);
      }
      return server.tool(name, ...args);
    },
    assertComplete() {
      const missing = Object.keys(TOOL_CLASSIFICATIONS).filter(name => !seen.has(name));
      if (missing.length) throw new Error('Classified tools were not encountered: ' + missing.join(', '));
    },
  });
}
