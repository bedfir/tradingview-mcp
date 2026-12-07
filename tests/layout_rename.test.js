/**
 * layoutRename unit tests — no TradingView connection needed (dependencies are injected).
 *
 * Run: node --test tests/layout_rename.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { layoutRename, layoutClone, layoutSwitch, layoutFavorite, layoutList } from '../src/core/ui.js';

const ok = { success: true, layout_id: '1', previous_name: 'Old', name: 'New' };

function makeDeps({ current = { id: '10', name: 'Active layout' }, renameResult = ok } = {}) {
  const calls = { switched: [], scripts: [] };
  return {
    calls,
    deps: {
      sleep: async () => {},
      layoutSwitch: async ({ name }) => { calls.switched.push(name); return { success: true }; },
      evaluate: async (script) => (script.includes('return { id:') ? current : true),
      evaluateAsync: async (script) => { calls.scripts.push(script); return renameResult; },
    },
  };
}

describe('layoutRename() — input validation', () => {
  it('requires new_name', async () => {
    await assert.rejects(() => layoutRename({}), /new_name is required/);
    await assert.rejects(() => layoutRename({ new_name: '   ' }), /new_name is required/);
  });

  it('rejects names that are too long', async () => {
    await assert.rejects(() => layoutRename({ new_name: 'x'.repeat(121) }), /too long/);
  });

  it('rejects control characters', async () => {
    await assert.rejects(() => layoutRename({ new_name: 'bad\nname' }), /control characters/);
  });
});

describe('layoutRename() — behaviour', () => {
  it('renames the active layout without switching', async () => {
    const { deps, calls } = makeDeps();
    const r = await layoutRename({ new_name: '  New  ', _deps: deps });
    assert.equal(r.success, true);
    assert.equal(r.action, 'renamed');
    assert.deepEqual(calls.switched, []);
    assert.ok(calls.scripts[0].includes('"New"'), 'name is trimmed and JSON-escaped into the script');
  });

  it('does not switch when name matches the active layout (case-insensitive)', async () => {
    const { deps, calls } = makeDeps();
    await layoutRename({ name: 'active LAYOUT', new_name: 'New', _deps: deps });
    assert.deepEqual(calls.switched, []);
  });

  it('does not switch when name is the active layout ID', async () => {
    const { deps, calls } = makeDeps();
    await layoutRename({ name: '10', new_name: 'New', _deps: deps });
    assert.deepEqual(calls.switched, []);
  });

  it('switches first when another layout is targeted', async () => {
    const { deps, calls } = makeDeps();
    await layoutRename({ name: 'Other layout', new_name: 'New', _deps: deps });
    assert.deepEqual(calls.switched, ['Other layout']);
  });

  it('escapes quotes so a name cannot break out of the script', async () => {
    const { deps, calls } = makeDeps();
    const evil = '"); window.x = 1; ("';
    await layoutRename({ new_name: evil, _deps: deps });
    assert.ok(calls.scripts[0].includes(JSON.stringify(evil)));
  });

  it('surfaces failures reported by TradingView', async () => {
    const { deps } = makeDeps({ renameResult: { success: false, error: 'Rename did not complete (name is "Old")' } });
    await assert.rejects(() => layoutRename({ new_name: 'New', _deps: deps }), /Rename did not complete/);
  });
});

describe('layoutRename() - injected scripts (executed in a vm)', () => {
  const makeWindow = (name, id, svcExtra = {}) => ({
    TradingViewApi: {
      _saveChartService: {
        _chartWidgetCollection: { metaInfo: { uid: { value: () => id }, name: { value: () => name } } },
        hasChanges: () => false,
        ...svcExtra,
      },
    },
  });

  it('does not treat a longer layout name as the requested one', async () => {
    const scripts = [];
    let call = 0;
    const deps = {
      sleep: async () => {},
      layoutSwitch: async () => ({ success: true, layout: 'Other layout', layout_id: '77' }),
      evaluate: async (script) => {
        if (script.includes('return { id:')) return { id: '10', name: 'Active layout' };
        scripts.push(script);
        // The old layout is still active for the first 3 polls, then the target loads.
        const active = ++call <= 3 ? { name: 'Other layout - archive', id: '5' } : { name: 'Other layout', id: '77' };
        return vm.runInNewContext(script, { window: makeWindow(active.name, active.id) });
      },
      evaluateAsync: async () => ({ success: true, layout_id: '77', previous_name: 'Other layout', name: 'New' }),
    };
    await layoutRename({ name: 'Other layout', new_name: 'New', _deps: deps });
    assert.equal(scripts.length, 4, 'must keep polling while the longer-named layout is active');
  });

  it('reports a failure instead of hanging when the save service throws', async () => {
    let script = '';
    const deps = {
      sleep: async () => {},
      layoutSwitch: async () => ({ success: true }),
      evaluate: async () => ({ id: '10', name: 'Active layout' }),
      evaluateAsync: async (s) => { script = s; return { success: true }; },
    };
    await layoutRename({ new_name: 'New', _deps: deps });
    const win = makeWindow('Old', '10', {
      getRenameController: () => ({ _doSaveCurrentLayout: () => {} }),
      hasChanges: () => { throw new Error('boom'); },
    });
    const result = await vm.runInNewContext(script, { window: win, setInterval, clearInterval, setTimeout, Promise, String });
    assert.equal(result.success, false);
    assert.match(result.error, /Save check failed: boom/);
  });
});

describe('layoutClone()', () => {
  const makeSvc = ({ withController = true, onClone } = {}) => {
    const state = { name: 'Source', uid: 'src1', changed: false };
    const svc = {
      _chartWidgetCollection: { metaInfo: { uid: { value: () => state.uid }, name: { value: () => state.name } } },
      hasChanges: () => state.changed,
      getSaveAsController: () => (withController ? { _doCloneCurrentLayout: (n) => onClone(state, n) } : {}),
    };
    return { state, window: { TradingViewApi: { _saveChartService: svc } } };
  };
  const run = async (script, win) => vm.runInNewContext(script, { window: win, setInterval, clearInterval, Promise, String });
  const deps = (capture) => ({
    sleep: async () => {},
    layoutSwitch: async () => ({ success: true }),
    evaluate: async () => ({ id: 'src1', name: 'Source' }),
    evaluateAsync: async (s) => { capture.script = s; return { success: true, layout_id: 'new1', source_layout_id: 'src1', source_name: 'Source', name: 'Copy' }; },
  });

  it('validates new_name like rename', async () => {
    await assert.rejects(() => layoutClone({}), /new_name is required/);
    await assert.rejects(() => layoutClone({ new_name: 'x'.repeat(121) }), /too long/);
    await assert.rejects(() => layoutClone({ new_name: 'a\tb' }), /control characters/);
  });

  it('clones the active layout without switching', async () => {
    const cap = {}; const switched = [];
    const d = { ...deps(cap), layoutSwitch: async ({ name }) => { switched.push(name); return { success: true }; } };
    const r = await layoutClone({ new_name: ' Copy ', _deps: d });
    assert.equal(r.action, 'cloned');
    assert.equal(r.source_layout_id, 'src1');
    assert.deepEqual(switched, []);
    assert.ok(cap.script.includes('"Copy"'));
  });

  it('succeeds when the copy gets a new id and the target name', async () => {
    const cap = {};
    await layoutClone({ new_name: 'Copy', _deps: deps(cap) });
    const { window } = makeSvc({ onClone: (s, n) => { s.name = n; s.uid = 'new1'; } });
    const res = await run(cap.script, window);
    assert.deepEqual(JSON.parse(JSON.stringify(res)), { success: true, source_layout_id: 'src1', source_name: 'Source', layout_id: 'new1', name: 'Copy' });
  });

  it('fails clearly when the clone controller is missing', async () => {
    const cap = {};
    await layoutClone({ new_name: 'Copy', _deps: deps(cap) });
    const { window } = makeSvc({ withController: false, onClone: () => {} });
    const res = await run(cap.script, window);
    assert.equal(res.success, false);
    assert.match(res.error, /Clone controller not available/);
  });

  it('surfaces a failure result as an error', async () => {
    const d = { ...deps({}), evaluateAsync: async () => ({ success: false, error: 'nope' }) };
    await assert.rejects(() => layoutClone({ new_name: 'Copy', _deps: d }), /nope/);
  });
});

describe('layoutSwitch() - passes the saved-chart object to TradingView', () => {
  const charts = [
    { id: 111, url: 'aaaaaaaa', name: '00 Macro / Contexte' },
    { id: 222, url: 'bbbbbbbb', name: '05 LAB · Recherche & Backtest' },
  ];
  const run = async (target) => {
    const loaded = [];
    const win = { TradingViewApi: { getSavedCharts: (cb) => cb(charts), loadChartFromServer: (arg) => loaded.push(arg) } };
    const deps = {
      evaluateAsync: async (script) => vm.runInNewContext(script, { window: win, setTimeout, Promise, String }),
      evaluate: async () => false,
    };
    const result = await layoutSwitch({ name: target, _deps: deps });
    return { loaded, result };
  };

  it('resolves a partial name and loads the chart object, not an id', async () => {
    const { loaded, result } = await run('05 LAB');
    assert.equal(loaded.length, 1);
    assert.equal(typeof loaded[0], 'object');
    assert.equal(loaded[0].url, 'bbbbbbbb');
    assert.equal(result.layout, '05 LAB · Recherche & Backtest');
  });

  it('resolves a numeric id and a short url id to the same chart object', async () => {
    assert.equal((await run('111')).loaded[0].url, 'aaaaaaaa');
    assert.equal((await run('bbbbbbbb')).loaded[0].id, 222);
  });

  it('reports an unknown layout', async () => {
    await assert.rejects(() => run('does not exist'), /not found/);
  });
});

describe('layoutFavorite()', () => {
  const charts = [
    { id: 111, url: 'aaaaaaaa', image_url: 'imgA', name: '00 Macro / Contexte', favorite: false },
    { id: 222, url: 'bbbbbbbb', image_url: 'imgB', name: '05 LAB', favorite: true },
  ];
  const run = async (target, favorite) => {
    const calls = [];
    const win = {
      TradingViewApi: {
        getSavedCharts: (cb) => cb(charts),
        _loadChartService: { _changeFavoriteState: async (map, id, img) => { calls.push({ map, id, img }); } },
      },
    };
    const deps = { evaluateAsync: async (script) => vm.runInNewContext(script, { window: win, setTimeout, Promise, String }) };
    const result = await layoutFavorite({ name: target, favorite, _deps: deps });
    return { result, calls };
  };

  it('requires a name', async () => {
    await assert.rejects(() => layoutFavorite({}), /name is required/);
  });

  it('sets a favorite with the explicit state, id and image_url', async () => {
    const { result, calls } = await run('Macro', true);
    assert.equal(result.action, 'favorited');
    assert.equal(result.changed, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { map: { 111: true }, id: 111, img: 'imgA' });
  });

  it('does nothing when the layout already has the requested state', async () => {
    const { result, calls } = await run('05 LAB', true);
    assert.equal(result.changed, false);
    assert.equal(calls.length, 0);
  });

  it('removes a favorite when favorite is false', async () => {
    const { result, calls } = await run('bbbbbbbb', false);
    assert.equal(result.action, 'unfavorited');
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].map)), { 222: false });
  });

  it('reports an unknown layout', async () => {
    await assert.rejects(() => run('nope', true), /not found/);
  });
});

describe('layoutList() favorite flag', () => {
  it('exposes favorite and url per layout', async () => {
    const win = { TradingViewApi: { getSavedCharts: (cb) => cb([{ id: 1, name: 'A', url: 'u1', favorite: true }, { id: 2, name: 'B' }]) } };
    const deps = { evaluateAsync: async (script) => vm.runInNewContext(script, { window: win, setTimeout, Promise }) };
    const r = await layoutList({ _deps: deps });
    assert.deepEqual(r.layouts.map(l => [l.name, l.favorite, l.url]), [['A', true, 'u1'], ['B', false, null]]);
  });
});

describe('layout resolution is strict (regressions from review)', () => {
  const resolveVia = async (charts, target, favorite = true) => {
    const calls = [];
    const win = {
      TradingViewApi: {
        getSavedCharts: (cb) => cb(charts),
        _loadChartService: { _changeFavoriteState: async (map, id) => { calls.push({ map, id }); } },
      },
    };
    const deps = { evaluateAsync: async (script) => vm.runInNewContext(script, { window: win, setTimeout, Promise, String }) };
    try { return { result: await layoutFavorite({ name: target, favorite, _deps: deps }), calls }; }
    catch (e) { return { error: e.message, calls }; }
  };

  it('refuses a target that is one layout ID and another layout exact name', async () => {
    const charts = [{ id: 1, url: 'aaaaaaaa', name: 'bbbbbbbb' }, { id: 2, url: 'bbbbbbbb', name: 'Other' }];
    const r = await resolveVia(charts, 'bbbbbbbb');
    assert.match(r.error, /Ambiguous target/);
    assert.equal(r.calls.length, 0);
  });

  it('does not fall back to a name containing a missing numeric ID', async () => {
    const r = await resolveVia([{ id: 1, url: 'aaaaaaaa', name: 'Archive 999' }], '999');
    assert.match(r.error, /not found/);
    assert.equal(r.calls.length, 0);
  });

  it('refuses a partial name that matches several layouts, and accepts a unique one', async () => {
    const charts = [{ id: 1, name: '01 PREP' }, { id: 2, name: '02 PREP LAB' }, { id: 3, name: '05 Journal' }];
    const many = await resolveVia(charts, 'PREP');
    assert.match(many.error, /ambiguous/i);
    assert.equal(many.calls.length, 0);
    const one = await resolveVia(charts, 'Journal');
    assert.equal(one.result.layout_id, 3);
  });

  it('refuses two layouts with the same exact name', async () => {
    const r = await resolveVia([{ id: 1, name: 'Unnamed' }, { id: 2, name: 'Unnamed' }], 'unnamed');
    assert.match(r.error, /Several layouts are named/);
  });

  it('resolves a chart that only has chartId', async () => {
    const r = await resolveVia([{ chartId: 123, name: 'Main' }], '123');
    assert.equal(r.result.name, 'Main');
  });

  it('treats the string "false" as removing the favorite', async () => {
    const r = await resolveVia([{ id: 1, name: 'A', favorite: true }], 'A', 'false');
    assert.equal(r.result.action, 'unfavorited');
    assert.equal(r.calls.length, 1);
  });

  it('layoutSwitch rejects an empty target instead of loading the first layout', async () => {
    await assert.rejects(() => layoutSwitch({}), /name is required/);
    await assert.rejects(() => layoutSwitch({ name: '   ' }), /name is required/);
  });

  it('layoutList keeps the numeric id and falls back to chartId', async () => {
    const win = { TradingViewApi: { getSavedCharts: (cb) => cb([{ id: 7, name: 'A' }, { chartId: 8, name: 'B' }, { name: 'C' }]) } };
    const deps = { evaluateAsync: async (script) => vm.runInNewContext(script, { window: win, setTimeout, Promise }) };
    const r = await layoutList({ _deps: deps });
    assert.deepEqual(r.layouts.map(l => l.id), [7, 8, null]);
  });
});