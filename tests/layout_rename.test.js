/**
 * layoutRename unit tests — no TradingView connection needed (dependencies are injected).
 *
 * Run: node --test tests/layout_rename.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { layoutRename } from '../src/core/ui.js';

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
