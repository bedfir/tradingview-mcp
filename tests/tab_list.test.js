/**
 * parseShellTab unit tests - no TradingView connection needed.
 *
 * Run: node --test tests/tab_list.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseShellTab, matchShellTabs, orderByShell } from '../src/core/tab.js';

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

describe('parseShellTab() - locale and edge cases', () => {
  it('keeps the symbol clean when the price uses space or NBSP thousands separators', () => {
    assert.equal(parseShellTab('CAC40▲ 7 237,00−0.86%/ Layout').symbol, 'CAC40');
    assert.equal(parseShellTab('CAC40▲ 7\u202f237,00−0.86%/ Layout').symbol, 'CAC40');
    assert.equal(parseShellTab('CAC40▲ 7\u00a0237,00−0.86%/ Layout').layout, 'Layout');
  });

  it('keeps "%" and "/" inside the layout name', () => {
    assert.equal(parseShellTab('ES1!▼ 5,000.00−0.10%/ Risk 50%/50 split').layout, 'Risk 50%/50 split');
  });
});

describe('matchShellTabs()', () => {
  const shell = (...names) => names.map((n, i) => ({ index: i, active: i === 0, text: `SYM▼ 1.00−0.10%/ ${n}` }));

  it('matches by unique layout name even when the shell order differs', () => {
    assert.deepEqual(matchShellTabs(['A', 'B'], shell('B', 'A')), [1, 0]);
  });

  it('falls back to position for duplicate names when the counts agree', () => {
    assert.deepEqual(matchShellTabs(['A', 'A'], shell('A', 'A')), [0, 1]);
  });

  it('leaves tabs unmatched when counts differ and names are not unique', () => {
    assert.deepEqual(matchShellTabs(['A', 'A', 'C'], shell('A', 'C')), [null, null, 1]);
  });

  it('matches the remaining tab by position when only some names are unique', () => {
    assert.deepEqual(matchShellTabs(['A', null], shell('A', 'New')), [0, 1]);
  });
});

describe('orderByShell()', () => {
  it('orders by the tab bar position and renumbers index', () => {
    const out = orderByShell([{ index: 0, id: 'b', shell_index: 1 }, { index: 1, id: 'a', shell_index: 0 }]);
    assert.deepEqual(out.map(t => [t.index, t.id]), [[0, 'a'], [1, 'b']]);
  });

  it('is stable across the MRU reordering CDP applies after a switch', () => {
    const before = orderByShell([{ id: 'a', shell_index: 0 }, { id: 'b', shell_index: 1 }]).map(t => t.id);
    const after = orderByShell([{ id: 'b', shell_index: 1 }, { id: 'a', shell_index: 0 }]).map(t => t.id);
    assert.deepEqual(before, after);
  });

  it('leaves the list untouched when a tab could not be matched', () => {
    const tabs = [{ id: 'b', shell_index: 1 }, { id: 'x' }];
    assert.equal(orderByShell(tabs), tabs);
    assert.deepEqual(orderByShell([]), []);
  });
});
describe('new-tab button selector', () => {
  it('targets the button itself, not the click-less container div', async () => {
    const { NEW_TAB_BUTTON_SELECTOR } = await import('../src/core/tab.js');
    assert.equal(NEW_TAB_BUTTON_SELECTOR, 'button.create-new-tab-button');
    // The wrapper's class starts with the same words; a substring selector would match it first.
    const container = '<div class="create-new-tab-button-container"><button class="iconButton create-new-tab-button"></button></div>';
    assert.ok(container.includes('class="create-new-tab-button-container"'));
    assert.ok(!NEW_TAB_BUTTON_SELECTOR.includes('[class*='));
  });
});
