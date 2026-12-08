/**
 * Exercise the real tool handlers with ESM core/connection dependencies replaced
 * before evaluation. VM modules run in a child so Node 20/22 need no extra flags
 * in package.json. No real core module, CDP client, or network API is loaded.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import { z } from 'zod';

const toolsUrl = new URL('../src/tools/', import.meta.url);
const file = fileURLToPath(import.meta.url);
const pineSource = '//@version=6\nindicator("test")\nplot(close)';
const rangeArchive = offset => {
  const from = 1000 + offset * 1000, to = from + 60;
  return { schema_version: 1, kind: 'range_report', archived_at: '2026-12-08T12:00:00.000Z',
    report: { success: true, entity_id: 'drawing-' + offset, symbol: 'DEMO:TEST', resolution: '60',
      tool: 'Rectangle', other_ranges: [], research_window: { from_date: new Date(from * 1000).toISOString().slice(0, 10), to_date: new Date(to * 1000).toISOString().slice(0, 10) },
      period: { from, to, from_iso: new Date(from * 1000).toISOString(), to_iso: new Date(to * 1000).toISOString(), bars: 2 },
      zone: { top: 110, bottom: 100, height: 10 },
      measured: { open: 100, close: 105, high: 109, low: 99, range: 10, change: 5, change_pct: 5, direction: 'up',
        total_volume: 20, avg_volume: 10, closes_inside_zone: 2, closes_above_zone: 0, closes_below_zone: 0 },
      breakout: null, bars_checked_after: 0,
      coverage: { loaded_history_starts: '1970-01-01T00:00:00.000Z', range_starts_before_loaded_history: false, bars_truncated: false },
    } };
};

const fixtures = {
  'range_compare.js': { range_archive_compare: ['compareRangeArchives', { before: rangeArchive(0), after: rangeArchive(1) }] },
  'alerts.js': {
    alert_create: ['create', { condition: 'crossing', price: 105, message: 'Unit test' }],
    alert_list: ['list'],
    alert_delete: ['deleteAlerts', { alert_id: 101, delete_all: false }],
  },
  'batch.js': {
    batch_run: ['batchRun', { symbols: ['DEMO:TEST'], timeframes: ['60'], action: 'get_ohlcv', delay_ms: 0, ohlcv_count: 25 }],
  },
  'capture.js': {
    capture_screenshot: ['captureScreenshot', { region: 'chart', filename: 'never-created', method: 'cdp', wait_for_render: true }],
  },
  'chart.js': {
    chart_get_state: ['getState'],
    chart_set_symbol: ['setSymbol', { symbol: 'DEMO:TEST' }],
    chart_set_timeframe: ['setTimeframe', { timeframe: '60' }],
    chart_set_type: ['setType', { chart_type: 'Candles' }],
    chart_manage_indicator: ['manageIndicator', { action: 'add', indicator: 'Moving Average', entity_id: 'study-1', inputs: '{"length":20}' }],
    chart_get_visible_range: ['getVisibleRange'],
    chart_set_visible_range: ['setVisibleRange', { from: 1700000000, to: 1700000600 }],
    chart_scroll_to_date: ['scrollToDate', { date: '2026-01-01' }],
    symbol_info: ['symbolInfo'],
    symbol_search: ['symbolSearch', { query: 'DEMO', type: 'stock' }],
  },
  'data.js': {
    data_get_ohlcv: ['getOhlcv', { count: 25, summary: true }],
    data_get_indicator: ['getIndicator', { entity_id: 'study-1' }],
    data_get_strategy_results: ['getStrategyResults'],
    data_get_trades: ['getTrades', { max_trades: 5 }],
    data_get_equity: ['getEquity'],
    quote_get: ['getQuote', { symbol: 'DEMO:TEST' }],
    depth_get: ['getDepth'],
    data_get_pine_lines: ['getPineLines', { study_filter: 'Demo', verbose: false }],
    data_get_pine_labels: ['getPineLabels', { study_filter: 'Demo', max_labels: 10, verbose: false }],
    data_get_pine_tables: ['getPineTables', { study_filter: 'Demo' }],
    data_get_pine_boxes: ['getPineBoxes', { study_filter: 'Demo', verbose: false }],
    data_get_study_values: ['getStudyValues', { verbose: false }],
  },
  'drawing.js': {
    draw_shape: ['drawShape', { shape: 'trend_line', point: { time: 1700000000, price: 100 }, point2: { time: 1700000600, price: 105 }, overrides: '{"linecolor":"#ffffff"}', text: 'Unit test' }],
    draw_list: ['listDrawings'],
    draw_clear: ['clearAll'],
    draw_remove_one: ['removeOne', { entity_id: 'drawing-1' }],
    draw_get_properties: ['getProperties', { entity_id: 'drawing-1' }],
  },
  'health.js': {
    tv_health_check: ['healthCheck'],
    tv_discover: ['discover'],
    tv_ui_state: ['uiState'],
    tv_launch: ['launch', { port: 9444, kill_existing: false }],
    tv_update: ['update.update', {}],
  },
  'indicators.js': {
    indicator_set_inputs: ['setInputs', { entity_id: 'study-1', inputs: '{"length":50}' }],
    indicator_toggle_visibility: ['toggleVisibility', { entity_id: 'study-1', visible: false }],
    indicator_search: ['searchStudies', { query: 'EMA', limit: 5 }],
    indicator_add: ['addStudyFromSearch', { query: 'EMA', match: 'Moving Average Exponential', section: 'Technicals' }],
  },
  'pane.js': {
    pane_list: ['list'],
    pane_set_layout: ['setLayout', { layout: '2h' }],
    pane_focus: ['focus', { index: 1 }],
    pane_set_symbol: ['setSymbol', { index: 1, symbol: 'DEMO:TEST' }],
  },
  'pine.js': {
    pine_get_source: ['getSource'],
    pine_set_source: ['setSource', { source: pineSource }],
    pine_compile: ['compile'],
    pine_get_errors: ['getErrors'],
    pine_save: ['save'],
    pine_get_console: ['getConsole'],
    pine_smart_compile: ['smartCompile'],
    pine_new: ['newScript', { type: 'indicator' }],
    pine_open: ['openScript', { name: 'Unit test' }],
    pine_list_scripts: ['listScripts'],
    pine_analyze: ['analyze', { source: pineSource }],
    pine_check: ['check', { source: pineSource }],
  },
  'replay.js': {
    replay_start: ['start', { date: '2026-01-01' }],
    replay_step: ['step'],
    replay_autoplay: ['autoplay', { speed: 1000 }],
    replay_stop: ['stop'],
    replay_trade: ['trade', { action: 'buy' }],
    replay_status: ['status'],
  },
  'watchlist.js': {
    watchlist_get: ['get'],
    watchlist_add: ['add', { symbol: 'DEMO:TEST' }],
    watchlist_add_bulk: ['addBulk', { symbols: ['DEMO:TEST', 'DEMO:OTHER'] }],
    watchlist_remove: ['remove', { symbols: ['DEMO:TEST'] }],
  },
};

function coveredFiles() {
  return readdirSync(toolsUrl).filter((name) => name.endsWith('.js')
    && !name.startsWith('_') && !name.startsWith('snapshot') && !['ui.js', 'tab.js', 'brief.js', 'range.js', 'alert_levels.js'].includes(name)).sort();
}

function methodFor(moduleFile, fixture) {
  const parts = fixture[0].split('.');
  return parts.length === 2 ? { module: parts[0], method: parts[1] }
    : { module: moduleFile.slice(0, -3), method: parts[0] };
}

function readResponse(response, errorExpected, message) {
  assert.ok(response && typeof response === 'object', 'Response must be an object');
  assert.ok(Array.isArray(response.content), 'content must be an array');
  assert.equal(response.content[0]?.type, 'text', 'First content item must be text');
  assert.equal(typeof response.content[0]?.text, 'string', 'content[0].text must be a string');
  let body;
  assert.doesNotThrow(() => { body = JSON.parse(response.content[0].text); }, 'content[0].text must contain JSON');
  if (errorExpected) {
    assert.equal(response.isError, true, 'isError must be true on core failure');
    assert.equal(body.success, false);
    assert.equal(body.error, message, 'Original core error message must be preserved');
  } else {
    assert.notEqual(response.isError, true, 'isError must not be true on success');
    assert.equal(body.success, true);
  }
  return body;
}

async function exercise(mutation = '') {
  assert.equal(typeof vm.SourceTextModule, 'function', 'Worker needs --experimental-vm-modules');
  const modules = coveredFiles();
  assert.deepEqual(modules, Object.keys(fixtures).sort(), 'Every in-scope module needs explicit fixtures');
  const rows = [];
  const coverage = [];
  const loadedSources = [];
  const mockedImports = new Set();
  const schemaGaps = [];
  const unknownImports = [];
  const formatterUrl = new URL('_format.js', toolsUrl).href;
  const connectionUrl = new URL('../connection.js', toolsUrl).href;

  for (const moduleFile of modules) {
    const state = { calls: [], cleanupCalls: 0, events: [], mode: 'success', cleanup: '' };
    const context = vm.createContext({});
    assert.equal(vm.runInContext('[typeof fetch, typeof process, typeof require, typeof WebSocket].join(",")', context),
      'undefined,undefined,undefined,undefined');
    const cache = new Map();
    const dependencies = new Map();
    for (const fixture of Object.values(fixtures[moduleFile])) {
      const expected = methodFor(moduleFile, fixture);
      const url = new URL('../core/' + expected.module + '.js', toolsUrl).href;
      if (!dependencies.has(url)) dependencies.set(url, new Set());
      dependencies.get(url).add(expected.method);
    }
    const options = (identifier) => ({ context, identifier, importModuleDynamically: async (specifier, referencing) => {
      const imported = await link(specifier, referencing);
      if (imported.status === 'unlinked') await imported.link(link);
      if (imported.status === 'linked') await imported.evaluate();
      return imported.namespace;
    } });
    const synthetic = (identifier, values) => new vm.SyntheticModule(Object.keys(values), function () {
      for (const [name, value] of Object.entries(values)) this.setExport(name, value);
    }, { context, identifier });
    async function link(specifier, referencing) {
      const url = specifier === 'zod' ? 'mock:zod' : new URL(specifier, referencing.identifier).href;
      if (cache.has(url)) return cache.get(url);
      let imported;
      if (url === 'mock:zod') {
        imported = synthetic(url, { z });
      } else if (url === formatterUrl) {
        loadedSources.push(url);
        imported = new vm.SourceTextModule(readFileSync(fileURLToPath(url), 'utf8'), options(url));
      } else if (dependencies.has(url)) {
        const values = {};
        for (const method of dependencies.get(url)) {
          values[method] = (...args) => {
            state.calls.push({ url, method, args: structuredClone(args) });
            if (state.mode === 'throw') throw state.error;
            if (state.mode === 'reject') return Promise.reject(state.error);
            return state.result;
          };
        }
        mockedImports.add(url);
        imported = synthetic(url, values);
      } else if (url === connectionUrl && moduleFile === 'watchlist.js') {
        mockedImports.add(url);
        imported = synthetic(url, { getClient: async () => {
          state.cleanupCalls++;
          if (state.cleanup === 'client-fails') throw new Error('Fake cleanup client failure');
          return { Input: { dispatchKeyEvent: async (event) => {
            state.events.push(structuredClone(event));
            if (state.cleanup === 'event-fails') throw new Error('Fake cleanup event failure');
          } } };
        } });
      } else {
        unknownImports.push(url);
        throw new Error('Unmocked import denied: ' + specifier);
      }
      cache.set(url, imported);
      return imported;
    }
    const url = new URL(moduleFile, toolsUrl).href;
    loadedSources.push(url);
    const module = new vm.SourceTextModule(readFileSync(fileURLToPath(url), 'utf8'), options(url));
    cache.set(url, module);
    await module.link(link);
    await module.evaluate();
    const registrations = [];
    const server = { tool: (name, description, schema, handler) => {
      assert.equal(typeof handler, 'function', name + ' handler');
      registrations.push({ name, description, schema, handler });
    } };
    const functions = new Set(Object.entries(module.namespace).filter(([name]) => /^register.*Tools$/.test(name)).map(([, value]) => value));
    assert.ok(functions.size > 0, moduleFile + ' has no registrar');
    for (const register of functions) register(server);
    assert.deepEqual(registrations.map(({ name }) => name).sort(), Object.keys(fixtures[moduleFile]).sort(),
      moduleFile + ': handler fixture coverage must be exact');
    for (const registration of registrations) {
      const { name, schema } = registration;
      const fixture = fixtures[moduleFile][name];
      const input = fixture[1] || {};
      const expected = methodFor(moduleFile, fixture);
      const expectedUrl = new URL('../core/' + expected.module + '.js', toolsUrl).href;
      const objectSchema = z.object(schema);
      assert.deepEqual(Object.keys(schema).sort(), Object.keys(input).sort(), name + ': supply a value for every schema field');
      const original = registration.handler;
      if (name === 'chart_get_state' && mutation === 'invalid-json') {
        registration.handler = async () => ({ content: [{ type: 'text', text: 'intentionally broken JSON' }] });
      } else if (name === 'chart_get_state' && mutation === 'no-error-flag') {
        registration.handler = async (args) => {
          const result = await original(args);
          delete result.isError;
          return result;
        };
      }
      coverage.push({ module: moduleFile, tool: name, core_module: expected.module, core_method: expected.method });
      const record = async (caseName, run) => {
        try { await run(); rows.push({ module: moduleFile, tool: name, case: caseName, passed: true }); }
        catch (error) { rows.push({ module: moduleFile, tool: name, case: caseName, passed: false, error: error.stack || String(error) }); }
      };
      const reset = (mode, cleanup = '') => {
        state.calls = [];
        state.cleanupCalls = 0;
        state.events = [];
        state.mode = mode;
        state.cleanup = cleanup;
        state.error = new Error('Fake core failure for ' + name + ': "offline"\nNo TradingView access');
        state.result = { success: true, probe: name, payload: { count: 1, label: 'fake core data' } };
      };
      const expectedArgs = (parsed) => {
        if (fixture.length < 2) return [];
        const values = Object.fromEntries(Object.keys(input).map((key) => [key, parsed[key]]));
        if (name === 'capture_screenshot') {
          values.waitForRender = values.wait_for_render;
          delete values.wait_for_render;
        }
        return [values];
      };
      const invoke = async (mode, args, cleanup = '') => {
        reset(mode, cleanup);
        const parsed = objectSchema.parse(args);
        const expectedResult = structuredClone(state.result);
        const response = await registration.handler(parsed);
        const body = readResponse(response, mode !== 'success', state.error.message);
        if (mode === 'success') assert.deepEqual(body, expectedResult, 'Handler must preserve core data');
        assert.deepEqual(state.calls, [{ url: expectedUrl, method: expected.method, args: expectedArgs(parsed) }],
          'Handler must call the expected fake core method exactly once with the parsed arguments');
        if (name !== 'watchlist_add' || mode === 'success') {
          assert.equal(state.cleanupCalls, 0);
          assert.deepEqual(state.events, []);
        } else {
          assert.equal(state.cleanupCalls, 1, 'Dynamic cleanup must use the fake connection');
          if (cleanup === 'client-fails') assert.deepEqual(state.events, []);
          else if (cleanup === 'event-fails') assert.equal(state.events.length, 1);
          else assert.deepEqual(state.events, [
            { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
            { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
          ]);
        }
      };
      await record('success/full arguments', () => invoke('success', input));
      // Use declared optional wrappers: coercion can accept undefined without
      // making the field optional in z.object (notably Zod 4 booleans).
      const minimal = Object.fromEntries(Object.entries(input).filter(([key]) =>
        !(schema[key] instanceof z.ZodOptional) || (name === 'chart_manage_indicator' && key === 'indicator')));
      if (JSON.stringify(minimal) !== JSON.stringify(input)) {
        await record('success/optional arguments omitted', () => invoke('success', minimal));
      }
      await record('core throws', () => invoke('throw', input));
      // analyze is intentionally synchronous; every other core reader is awaited.
      if (name !== 'pine_analyze') await record('core rejects asynchronously', () => invoke('reject', input));
      if (name === 'watchlist_add') {
        await record('core error survives cleanup client failure', () => invoke('throw', input, 'client-fails'));
        await record('core error survives cleanup event failure', () => invoke('throw', input, 'event-fails'));
      }
      const invalid = [
        ['schema rejects null argument object', null],
        ['schema rejects array argument object', []],
      ];
      for (const [key, value] of Object.entries(input)) {
        if (typeof value === 'string') invalid.push(['schema rejects non-string ' + key, { ...input, [key]: {} }]);
        else if (typeof value === 'number') {
          invalid.push(['schema rejects nonnumeric ' + key, { ...input, [key]: 'not-a-number' }]);
          invalid.push(['schema rejects nonfinite ' + key, { ...input, [key]: Infinity }]);
        } else if (Array.isArray(value)) {
          invalid.push(['schema rejects non-array ' + key, { ...input, [key]: 'not-an-array' }]);
          invalid.push(['schema rejects invalid element of ' + key, { ...input, [key]: [42] }]);
        } else if (typeof value === 'boolean' && name === 'capture_screenshot') {
          invalid.push(['schema rejects non-boolean ' + key, { ...input, [key]: 'false' }]);
        } else if (value && typeof value === 'object') {
          invalid.push(['schema rejects non-object ' + key, { ...input, [key]: null }]);
          if (Object.hasOwn(value, 'time')) {
            invalid.push(['schema rejects invalid nested time in ' + key, { ...input, [key]: { ...value, time: 'not-a-number' } }]);
          }
        }
      }
      if (name === 'pine_new') invalid.push(['schema rejects unknown script type', { type: 'not-a-script-type' }]);
      if (name === 'chart_manage_indicator') invalid.push(['schema rejects unknown action', { ...input, action: 'not-an-action' }]);
      for (const [label, args] of invalid) {
        await record(label, () => {
          reset('success');
          assert.equal(objectSchema.safeParse(args).success, false, 'Invalid input must be rejected by z.object(schema)');
          assert.deepEqual(state.calls, [], 'Schema validation must not call any core method');
          assert.equal(state.cleanupCalls, 0);
        });
      }
      const gapProbes = {
        pane_focus: { ...input, index: -1 },
        pane_set_symbol: { ...input, index: -1 },
        data_get_ohlcv: { ...input, count: 501 },
        tv_launch: { ...input, port: 65536 },
      };
      if (gapProbes[name] && objectSchema.safeParse(gapProbes[name]).success) {
        schemaGaps.push({ module: moduleFile, tool: name, input: gapProbes[name], reason: 'Existing schema has no numeric range constraint; src/ is unchanged' });
      }
      for (const [key, value] of Object.entries(input)) {
        if (typeof value === 'boolean' && name !== 'capture_screenshot') {
          const result = objectSchema.safeParse({ ...input, [key]: 'false' });
          if (result.success && result.data[key] === true) {
            schemaGaps.push({ module: moduleFile, tool: name, field: key, reason: 'Existing z.coerce.boolean converts the string false to true; no rejection is asserted for unsupported constraints' });
          }
        }
      }
    }
  }
  assert.deepEqual(unknownImports, [], 'No unexpected import may fall back to real modules');
  assert.ok(loadedSources.every((url) => url.startsWith(toolsUrl.href)), 'Only real tool/formatter sources may execute');
  return { modules, coverage, rows, loaded_sources: [...new Set(loadedSources)], mocked_imports: [...mockedImports].sort(), schema_gaps: schemaGaps };
}

function runWorker(mutation = '') {
  const env = { ...process.env, NODE_OPTIONS: '', NODE_DISABLE_COMPILE_CACHE: '1' };
  delete env.NODE_V8_COVERAGE;
  delete env.NODE_COMPILE_CACHE;
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--experimental-vm-modules', file, '--mcp-handler-worker', mutation], {
    env, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024,
  });
  let data;
  try { data = JSON.parse(result.stdout); }
  catch { data = { setup_error: 'Worker did not return JSON: ' + (result.error?.message || result.stderr || result.stdout) }; }
  return { status: result.status, stderr: result.stderr, data };
}

if (process.argv[2] === '--mcp-handler-worker') {
  let payload;
  try { payload = await exercise(process.argv[3] || ''); }
  catch (error) { payload = { setup_error: error.stack || String(error) }; }
  await new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(payload) + '\n', (error) => error ? reject(error) : resolve());
  });
  process.exitCode = payload.setup_error || payload.rows.some(({ passed }) => !passed) ? 1 : 0;
} else {
  const { describe, it } = await import('node:test');
  const worker = runWorker(process.env.TV_MCP_HANDLER_MUTATION || '');
  if (worker.data.setup_error) {
    it('MCP handler worker initializes without real core imports', () => assert.fail(worker.data.setup_error));
  } else {
    describe('MCP tool handlers without CDP', () => {
      for (const module of worker.data.modules) {
        describe(module, () => {
          for (const row of worker.data.rows.filter((row) => row.module === module)) {
            it(row.tool + ' / ' + row.case, () => assert.equal(row.passed, true, row.error));
          }
        });
      }
      it('covers every in-scope module and registered handler', () => {
        assert.deepEqual(worker.data.modules, coveredFiles());
        assert.equal(new Set(worker.data.coverage.map(({ tool }) => tool)).size, worker.data.coverage.length);
        assert.equal(worker.status, 0, worker.stderr);
      });
      it('reports existing schema limitations without modifying or falsely testing constraints', (t) => {
        for (const gap of worker.data.schema_gaps) t.diagnostic(JSON.stringify(gap));
      });
      for (const mutation of ['invalid-json', 'no-error-flag']) {
        it('control: a deliberately broken handler fails the same checks (' + mutation + ')', () => {
          const broken = runWorker(mutation);
          assert.equal(broken.data.setup_error, undefined, broken.data.setup_error);
          assert.equal(broken.status, 1, 'Broken handler must make the worker fail');
          const failed = broken.data.rows.filter(({ passed }) => !passed);
          assert.ok(failed.some(({ tool, case: name, error }) => tool === 'chart_get_state'
            && (mutation === 'invalid-json' ? name.startsWith('success/') && error.includes('must contain JSON')
              : name === 'core throws' && error.includes('isError must be true'))),
          'Control must fail on the intended response assertion, not an unrelated setup error');
          assert.ok(failed.every(({ tool }) => tool === 'chart_get_state'), 'Mutation must stay local to one registered handler');
        });
      }
    });
  }
}
