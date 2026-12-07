/**
 * parseShellTab unit tests - no TradingView connection needed.
 *
 * Run: node --test tests/tab_list.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseShellTab } from '../src/core/tab.js';

describe('parseShellTab()', () => {
  it('extracts symbol and layout from a shell tab label', () => {
    const p = parseShellTab('MES1!▼ 7,237.00−0.86%/ 00 Macro / Contexte');
    assert.equal(p.symbol, 'MES1!');
    assert.equal(p.layout, '00 Macro / Contexte');
  });

  it('handles an up arrow, plain minus and a layout with accents', () => {
    const p = parseShellTab('DXY▲ 104.662-0.27%/ 03 INTERMARCHÉ · Risk on-off');
    assert.equal(p.symbol, 'DXY');
    assert.equal(p.layout, '03 INTERMARCHÉ · Risk on-off');
  });

  it('handles a positive change and a missing arrow', () => {
    const p = parseShellTab('CME_MINI:NQ1! 21,500.25+0.40%/ 02 EXECUTION · ES-NQ-MES');
    assert.equal(p.symbol, 'CME_MINI:NQ1!');
    assert.equal(p.layout, '02 EXECUTION · ES-NQ-MES');
  });

  it('returns nulls and the raw text for an unrecognised shape', () => {
    const p = parseShellTab('New tab');
    assert.equal(p.symbol, null);
    assert.equal(p.layout, null);
    assert.equal(p.raw, 'New tab');
    assert.deepEqual(parseShellTab(undefined), { symbol: null, layout: null, raw: '' });
  });
});
