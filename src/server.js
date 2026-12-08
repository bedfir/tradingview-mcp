import { resolveToolProfile, createProfiledRegistrar, READ_PROFILE_INSTRUCTIONS } from './tool_profiles.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerHealthTools } from './tools/health.js';
import { registerChartTools } from './tools/chart.js';
import { registerPineTools } from './tools/pine.js';
import { registerDataTools } from './tools/data.js';
import { registerCaptureTools } from './tools/capture.js';
import { registerDrawingTools } from './tools/drawing.js';
import { registerAlertTools } from './tools/alerts.js';
import { registerBatchTools } from './tools/batch.js';
import { registerReplayTools } from './tools/replay.js';
import { registerIndicatorTools } from './tools/indicators.js';
import { registerWatchlistTools } from './tools/watchlist.js';
import { registerUiTools } from './tools/ui.js';
import { registerPaneTools } from './tools/pane.js';
import { registerTabTools } from './tools/tab.js';
import { registerSnapshotTools } from './tools/snapshot.js';
import { registerSnapshotDiffTools } from './tools/snapshot_diff.js';
import { registerSnapshotTimelineTools } from './tools/snapshot_timeline.js';
import { registerSnapshotReviewTools } from './tools/snapshot_review.js';
import { registerBriefTools } from './tools/brief.js';
import { registerRangeTools } from './tools/range.js';
import { registerRangeCompareTools } from './tools/range_compare.js';
import { registerAlertLevelTools } from './tools/alert_levels.js';

const profile = resolveToolProfile();
const server = new McpServer(
  {
    name: 'tradingview',
    version: '2.0.0',
    description: 'AI-assisted TradingView chart analysis and Pine Script development via Chrome DevTools Protocol',
  },
  {
    instructions: profile === 'read' ? READ_PROFILE_INSTRUCTIONS : `TradingView MCP — tools for reading and controlling a live TradingView Desktop chart.

TOOL SELECTION GUIDE — use this to pick the right tool:

Reading your chart:
- chart_get_state → get symbol, timeframe, all indicator names + entity IDs (call first)
- chart_snapshot → collect chart context, quote, compact OHLCV and indicator values in one read-only report. Pass panes="all" on a multi-chart layout (2x2 etc.): by default only the active pane is read, so without it you see a fraction of the screen
- chart_brief → rank several symbols by change in one call (temporarily switches the chart, always restores it)
- range_report → measure a rectangle drawn on the chart (period, zone, high/low, breakout); use research_window to look up macro events for that period
- chart_snapshot_review → review saved captures across symbols and timeframes with quote changes and coverage gaps
- chart_snapshot_timeline → summarize saved captures chronologically with quote statistics, indicator series and explicit gaps
- data_get_study_values → get current numeric values from ALL visible indicators (RSI, MACD, BB, EMA, etc.)
- quote_get → get real-time price snapshot (last, OHLC, volume)
- data_get_ohlcv → get price bars. ALWAYS pass summary=true unless you need individual bars

Reading custom Pine indicator output (line.new/label.new/table.new/box.new drawings):
- data_get_pine_lines → horizontal price levels from custom indicators (deduplicated, sorted)
- data_get_pine_labels → text annotations with prices ("PDH 24550", "Bias Long", etc.)
- data_get_pine_tables → table data as formatted rows (session stats, analytics dashboards)
- data_get_pine_boxes → price zones as {high, low} pairs
- ALWAYS pass study_filter to target a specific indicator by name (e.g., study_filter="Profiler")
- Indicators must be VISIBLE on chart for these to work

Changing the chart:
- chart_set_symbol, chart_set_timeframe, chart_set_type → change ticker/resolution/style
- chart_manage_indicator → add/remove studies. USE FULL NAMES: "Relative Strength Index" not "RSI"
- chart_scroll_to_date → jump to a date (ISO format)
- indicator_set_inputs → change indicator settings (length, source, etc.)

Pine Script development:
- pine_set_source → inject code, pine_smart_compile → compile + check errors
- pine_get_errors → read errors, pine_get_console → read log output
- WARNING: pine_get_source can return 200KB+ for complex scripts — avoid unless editing

Screenshots: capture_screenshot → regions: "full", "chart", "strategy_tester"
Replay: replay_start → replay_step → replay_trade → replay_status → replay_stop
Batch: batch_run → run action across multiple symbols/timeframes
Drawing: draw_shape → horizontal_line, trend_line, rectangle, text
Alerts: alert_create, alert_list, alert_delete
alerts_from_levels → create price alerts from Pine indicator levels (dry run by default; apply=true creates them)
Launch: tv_launch → auto-detect and start TradingView with CDP on any platform
Panes: pane_list, pane_set_layout (s, 2h, 2v, 4, 6, 8), pane_focus, pane_set_symbol
Tabs: tab_list, tab_new, tab_close, tab_switch

Offline range journal: range_archive_compare accepts two complete archive objects; no preliminary chart call or TradingView connection is needed.

CONTEXT MANAGEMENT:
- ALWAYS use summary=true on data_get_ohlcv
- ALWAYS use study_filter on pine tools when you know which indicator you want
- NEVER use verbose=true unless user specifically asks for raw data
- Prefer capture_screenshot for visual context over pulling large datasets
- Call chart_get_state ONCE at start, reuse entity IDs`,
  }
);

// Classify every attempted registration before exposing tools to the transport.
const toolServer = createProfiledRegistrar(server, profile);
// Register all tool groups
registerHealthTools(toolServer);
registerChartTools(toolServer);
registerPineTools(toolServer);
registerDataTools(toolServer);
registerCaptureTools(toolServer);
registerDrawingTools(toolServer);
registerAlertTools(toolServer);
registerAlertLevelTools(toolServer);
registerBatchTools(toolServer);
registerReplayTools(toolServer);
registerIndicatorTools(toolServer);
registerWatchlistTools(toolServer);
registerUiTools(toolServer);
registerPaneTools(toolServer);
registerTabTools(toolServer);
registerSnapshotTools(toolServer);
registerSnapshotDiffTools(toolServer);
registerSnapshotTimelineTools(toolServer);
registerSnapshotReviewTools(toolServer);
registerBriefTools(toolServer);
registerRangeTools(toolServer);
registerRangeCompareTools(toolServer);

toolServer.assertComplete();

// Startup notice (stderr so it doesn't interfere with MCP stdio protocol)
process.stderr.write('⚠  tradingview-mcp  |  Unofficial tool. Not affiliated with TradingView Inc. or Anthropic.\n');
process.stderr.write('   Ensure your usage complies with TradingView\'s Terms of Use.\n\n');

// Start stdio transport
const transport = new StdioServerTransport();
await server.connect(transport);
