/**
 * Regression tests for tool parameter schemas: text booleans must never be
 * coerced by truthiness, and documented numeric bounds must be enforced.
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { z } from 'zod';

const toolsUrl = new URL('../src/tools/', import.meta.url);
const schemas = new Map();

function parse(tool, input) {
  return z.object(schemas.get(tool)).safeParse(input);
}

describe('MCP tool parameter schemas', () => {
  before(async () => {
    for (const file of readdirSync(toolsUrl).filter((name) => name.endsWith('.js') && !name.startsWith('_'))) {
      const module = await import(new URL(file, toolsUrl).href);
      for (const [name, register] of Object.entries(module)) {
        if (!/^register.*Tools$/.test(name)) continue;
        register({ tool: (tool, _description, schema) => schemas.set(tool, schema) });
      }
    }
  });

  it('parses boolean parameters from text and numbers without truthiness coercion', () => {
    const cases = [
      ['alert_delete', 'delete_all'], ['data_get_ohlcv', 'summary'], ['tv_launch', 'kill_existing'],
      ['indicator_toggle_visibility', 'visible'], ['data_get_pine_lines', 'verbose'],
    ];
    for (const [tool, key] of cases) {
      const base = tool === 'indicator_toggle_visibility' ? { entity_id: 'x' } : {};
      for (const [input, expected] of [[true, true], [false, false], ['true', true], ['false', false], [' FALSE ', false], ['1', true], ['0', false], [1, true], [0, false]]) {
        const result = parse(tool, { ...base, [key]: input });
        assert.ok(result.success, tool + '.' + key + ' rejected ' + JSON.stringify(input));
        assert.equal(result.data[key], expected, tool + '.' + key + ' parsed ' + JSON.stringify(input));
      }
      for (const bad of ['yes', 'no', '', 2, null, {}]) {
        assert.equal(parse(tool, { ...base, [key]: bad }).success, false, tool + '.' + key + ' accepted ' + JSON.stringify(bad));
      }
    }
  });

  it('enforces documented numeric bounds', () => {
    const rejected = [
      ['data_get_ohlcv', { count: 501 }], ['data_get_ohlcv', { count: 0 }], ['data_get_ohlcv', { count: 1.5 }],
      ['tv_launch', { port: 0 }], ['tv_launch', { port: 65536 }],
      ['pane_focus', { index: -1 }], ['pane_set_symbol', { index: -1, symbol: 'X' }], ['tab_switch', { index: -1 }],
      ['batch_run', { symbols: ['ES1!'], action: 'get_ohlcv', ohlcv_count: 501 }],
    ];
    for (const [tool, input] of rejected) {
      assert.equal(parse(tool, input).success, false, tool + ' accepted ' + JSON.stringify(input));
    }
    const accepted = [
      ['data_get_ohlcv', { count: 500 }], ['data_get_ohlcv', { count: 1 }], ['tv_launch', { port: 9222 }],
      ['tv_launch', { port: 65535 }], ['pane_focus', { index: 0 }], ['tab_switch', { index: 0 }],
    ];
    for (const [tool, input] of accepted) {
      assert.ok(parse(tool, input).success, tool + ' rejected ' + JSON.stringify(input));
    }
  });
});