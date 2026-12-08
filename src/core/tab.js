/**
 * Core tab management logic.
 *
 * TradingView Desktop's tab bar lives in a separate Electron shell window
 * (app/window/index.html), not in the chart pages themselves. CDP-level
 * activation (/json/activate) and synthesized Ctrl+T/Ctrl+W key events do
 * not drive it (Electron accelerators don't fire from CDP input), so tab
 * switching/creation/closing click the shell window's DOM directly:
 * `.tabs-container .tab`, its close button, and `create-new-tab-button`.
 * (Approach from issue #155 and PR #163, verified on Desktop 3.1.0.)
 */
import CDP from 'chrome-remote-interface';
import { cdpHttpUrl, cdpEndpoint } from '../cdp_http.js';
import { getClient, reconnectTo, CDP_HOST, CDP_PORT } from '../connection.js';

/**
 * Parse the text of a shell tab, e.g. "MES1!▼ 7,237.00−0.86%/ 00 Macro / Contexte",
 * into { symbol, layout }. The layout name follows the "%/ " that ends the price
 * change and may itself contain "/". Returns nulls when the text has another shape.
 */
export function parseShellTab(text) {
  const raw = String(text || '').trim();
  // The first "%/" ends the price change (prices may use spaces or NBSP as thousands separators),
  // so everything after it is the layout name, even if that name contains "/" or "%".
  const marker = raw.match(/%\s*\/\s*/u);
  if (!marker) return { symbol: null, layout: null, raw };
  const head = raw.slice(0, marker.index);
  const layout = raw.slice(marker.index + marker[0].length).trim();
  const arrow = head.search(/[▼▲]/u);
  const symbol = (arrow > 0 ? head.slice(0, arrow) : head.trim().split(/\s+/u)[0]).trim();
  return { symbol: symbol || null, layout: layout || null, raw };
}

/**
 * Match shell tabs to CDP chart tabs. Identity first: a shell tab and a target that share a
 * layout name, when that name is unique on both sides. Leftovers fall back to the same position,
 * but only when both lists have the same length. Returns shellIndexForTab[] (null = unmatched).
 */
export function matchShellTabs(layoutNames, shell) {
  const parsed = shell.map(s => parseShellTab(s.text));
  const count = (arr, v) => arr.filter(x => x === v).length;
  const shellNames = parsed.map(p => p.layout);
  const result = new Array(layoutNames.length).fill(null);
  const used = new Set();
  shell.forEach((_, si) => {
    const name = shellNames[si];
    if (!name || count(shellNames, name) !== 1 || count(layoutNames, name) !== 1) return;
    const ti = layoutNames.indexOf(name);
    result[ti] = si;
    used.add(si);
  });
  if (shell.length === layoutNames.length) {
    layoutNames.forEach((_, ti) => {
      if (result[ti] === null && !used.has(ti)) { result[ti] = ti; used.add(ti); }
    });
  }
  return result;
}

/**
 * CDP lists page targets in most-recently-activated order, which changes on every tab switch.
 * When every tab is matched to the shell tab bar, reorder by the bar's visual order so that
 * `index` is stable across calls and matches what the user sees. Otherwise return unchanged.
 */
export function orderByShell(tabs) {
  if (!tabs.length || !tabs.every(t => Number.isInteger(t.shell_index))) return tabs;
  const sorted = [...tabs].sort((a, b) => a.shell_index - b.shell_index);
  sorted.forEach((t, i) => { t.index = i; });
  return sorted;
}

/** Read the tab bar of the Electron shell: [{ index, active, symbol, layout, raw }]. */
async function readShellTabs() {
  return withShell((evalIn) => evalIn(`
    [].slice.call(document.querySelectorAll('.tabs-container .tab')).map(function(t, i) {
      return { index: i, active: /(^|\\s)active(\\s|$)/.test(String(t.className)), text: (t.textContent || '').trim() };
    })
  `));
}

/**
 * List all open chart tabs (CDP page targets, in the tab bar's visual order when it can be read), enriched with the active flag,
 * symbol and layout name read from the shell tab bar when it can be matched.
 */
export async function list() {
  const resp = await fetch(await cdpHttpUrl('/json/list', { host: CDP_HOST, port: CDP_PORT }));
  const targets = await resp.json();

  // Chart tabs plus new-tab landing pages (layout picker), so every tab in the
  // top bar is listable and switchable.
  const tabs = targets
    .filter(t => t.type === 'page' && (/tradingview\.com\/chart/i.test(t.url) || t.title === 'New tab'))
    .map((t, i) => ({
      index: i,
      id: t.id,
      title: t.title.replace(/^Live stock.*charts on /, ''),
      url: t.url,
      chart_id: t.url.match(/\/chart\/([^/?]+)/)?.[1] || null,
      is_chart: /tradingview\.com\/chart/i.test(t.url),
    }));

  // Enrich from the shell tab bar, matching each tab to its CDP target by layout name
  // (position only as a fallback). Any failure leaves the basic list untouched.
  let activeIndex = null;
  try {
    const shell = (await readShellTabs()) || [];
    const layoutNames = await Promise.all(tabs.map(t => (t.is_chart
      ? withTarget(t.id, (evalIn) => evalIn(`String(window.TradingViewApi._saveChartService._chartWidgetCollection.metaInfo.name.value())`)).catch(() => null)
      : null)));
    const match = matchShellTabs(layoutNames, shell);
    match.forEach((si, ti) => {
      if (si === null) return;
      const p = parseShellTab(shell[si].text);
      tabs[ti].active = shell[si].active;
      tabs[ti].symbol = p.symbol;
      tabs[ti].layout = layoutNames[ti] || p.layout;
      tabs[ti].shell_index = si;
      if (shell[si].active) activeIndex = ti;
    });
  } catch { /* no shell window: return the basic list */ }

  const ordered = orderByShell(tabs);
  if (ordered !== tabs) activeIndex = ordered.findIndex(t => t.active);
  return { success: true, tab_count: ordered.length, active_index: activeIndex, tabs: ordered };
}

/**
 * Run fn with a CDP client attached to the Electron shell window that owns
 * the tab bar. There can be several app/window/index.html targets; the shell
 * is the one whose DOM actually contains `.tabs-container .tab`.
 */
async function withShell(fn) {
  const resp = await fetch(await cdpHttpUrl('/json/list', { host: CDP_HOST, port: CDP_PORT }));
  const targets = await resp.json();
  const candidates = targets.filter(t => t.type === 'page' && /\/window\/index\.html/i.test(t.url || ''));

  for (const cand of candidates) {
    let c = null;
    try {
      c = await CDP({ ...(await cdpEndpoint({ host: CDP_HOST, port: CDP_PORT })), target: cand.id });
      const probe = await c.Runtime.evaluate({
        expression: `!!document.querySelector('.tabs-container .tab')`,
        returnByValue: true,
      });
      if (probe.result?.value) {
        const out = await fn(async (expression) => {
          const { result } = await c.Runtime.evaluate({ expression, returnByValue: true });
          return result?.value;
        });
        await c.close();
        return out;
      }
      await c.close();
    } catch {
      try { if (c) await c.close(); } catch { /* already gone */ }
    }
  }
  throw new Error('TradingView shell window (tab bar) not found. Is this TradingView Desktop with tabs?');
}

/** Check whether a CDP page target is the visible one. */
async function isTargetVisible(targetId) {
  let c = null;
  try {
    c = await CDP({ ...(await cdpEndpoint({ host: CDP_HOST, port: CDP_PORT })), target: targetId });
    const { result } = await c.Runtime.evaluate({ expression: 'document.visibilityState', returnByValue: true });
    return result?.value === 'visible';
  } catch {
    return false;
  } finally {
    try { if (c) await c.close(); } catch { /* already gone */ }
  }
}

/**
 * The new-tab control in the shell. `[class*="create-new-tab"]` also matches the wrapper div
 * (`create-new-tab-button-container`), which has no click handler: clicking it did nothing, so
 * tab_new reported a tab that never opened. Only the inner button opens a tab.
 */
export const NEW_TAB_BUTTON_SELECTOR = 'button.create-new-tab-button';

/** Find an open new-tab landing page target (shows the layout picker). */
async function findLandingTarget() {
  const resp = await fetch(await cdpHttpUrl('/json/list', { host: CDP_HOST, port: CDP_PORT }));
  const targets = await resp.json();
  return targets.find(t => t.type === 'page' && t.title === 'New tab') || null;
}

/** Run fn with an eval helper attached to a specific target. */
async function withTarget(targetId, fn) {
  let c = null;
  try {
    c = await CDP({ ...(await cdpEndpoint({ host: CDP_HOST, port: CDP_PORT })), target: targetId });
    return await fn(async (expression) => {
      const { result } = await c.Runtime.evaluate({ expression, returnByValue: true });
      return result?.value;
    });
  } finally {
    try { if (c) await c.close(); } catch { /* already gone */ }
  }
}

/**
 * Open a new chart tab by clicking the shell window's new-tab button.
 * With `layout`, also picks from the landing page's layout list:
 *   layout: 'new'    -> click "Create new layout" (blank chart, saved as Unnamed)
 *   layout: '<name>' -> open the saved layout whose title contains <name>
 * Reuses an already-open landing tab instead of opening another one.
 */
export async function newTab({ layout, name } = {}) {
  let landing = await findLandingTarget();
  let shellCounts = null;

  if (!landing) {
    shellCounts = await withShell(async (evalIn) => {
      const before = await evalIn(`document.querySelectorAll('.tabs-container .tab').length`);
      const clicked = await evalIn(`
        (function() {
          var btn = document.querySelector(${JSON.stringify(NEW_TAB_BUTTON_SELECTOR)});
          if (!btn) return false;
          btn.click();
          return true;
        })()
      `);
      if (!clicked) throw new Error('New-tab button not found in shell window.');
      await new Promise(r => setTimeout(r, 1500));
      const after = await evalIn(`document.querySelectorAll('.tabs-container .tab').length`);
      return { before, after };
    });
    landing = await findLandingTarget();
  }

  if (!layout) {
    const state = await list();
    return {
      success: shellCounts ? shellCounts.after > shellCounts.before && !!landing : !!landing,
      action: 'new_tab_opened',
      note: 'Tab is on the layout picker. Call tab_new with layout: "new" or a saved layout name to open a chart in it.',
      ...state,
    };
  }

  if (!landing) {
    throw new Error(shellCounts && shellCounts.after <= shellCounts.before
      ? 'The new-tab button was clicked but no tab opened (the tab bar still has ' + shellCounts.after + ' tabs).'
      : 'New tab opened but its landing page target was not found.');
  }

  // Snapshot existing chart targets so we can spot the one the pick creates.
  const beforeResp = await fetch(await cdpHttpUrl('/json/list', { host: CDP_HOST, port: CDP_PORT }));
  const chartIdsBefore = new Set(
    (await beforeResp.json())
      .filter(t => t.type === 'page' && /tradingview\.com\/chart/i.test(t.url))
      .map(t => t.id)
  );

  const wantNew = String(layout).trim().toLowerCase() === 'new';
  const layoutName = name || 'New layout';
  const picked = await withTarget(landing.id, async (evalIn) => {
    if (wantNew) {
      // "Create new layout" opens a naming dialog; the Create button stays
      // disabled until the name input is filled (React controlled input, so
      // the native value setter + input event are required).
      await evalIn(`(function(){ var b = document.querySelector('.create-new-layout-button'); if (b) b.click(); })()`);
      await new Promise(r => setTimeout(r, 700));
      const filled = await evalIn(`
        (function() {
          // The dialog's name field (not the landing page's Search box).
          var inp = document.querySelector('input[placeholder="My layout"]');
          if (!inp) {
            var dlg = document.querySelector('[class*="dialog"], [role="dialog"]');
            if (dlg) inp = dlg.querySelector('input');
          }
          if (!inp) return 'no-dialog-input';
          var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(inp, ${JSON.stringify(name || 'New layout')});
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          return 'filled';
        })()
      `);
      if (filled !== 'filled') throw new Error(`Create-layout dialog did not open as expected (${filled}).`);
      await new Promise(r => setTimeout(r, 400));
      const created = await evalIn(`
        (function() {
          var scope = document.querySelector('[class*="dialog"], [role="dialog"]') || document;
          var btns = scope.querySelectorAll('button');
          for (var i = 0; i < btns.length; i++) {
            var t = (btns[i].textContent || '').trim().toLowerCase();
            if (t === 'create' && !btns[i].disabled) { btns[i].click(); return true; }
          }
          return false;
        })()
      `);
      if (!created) throw new Error('Create button not found or still disabled in the layout dialog.');
      return layoutName;
    }
    const clickByTitle = `
      (function() {
        var q = ${JSON.stringify(String(layout).toLowerCase())};
        var items = document.querySelectorAll('.layout-list-item');
        for (var i = 0; i < items.length; i++) {
          var t = items[i].querySelector('.layout-list-item-title');
          if (t && t.textContent.trim().toLowerCase().indexOf(q) !== -1) {
            items[i].click();
            return t.textContent.trim();
          }
        }
        return null;
      })()
    `;
    let foundTitle = await evalIn(clickByTitle);
    if (!foundTitle) {
      // Not in the recents — expand the full layout list and retry.
      await evalIn(`(function(){ var b = document.querySelector('.layout-list-expand-button'); if (b) b.click(); })()`);
      await new Promise(r => setTimeout(r, 800));
      foundTitle = await evalIn(clickByTitle);
    }
    return foundTitle;
  });

  if (!picked) throw new Error(`Layout matching "${layout}" not found in the layout list.`);

  // The chart loads under a NEW CDP target: the file:// landing -> https://
  // chart navigation swaps renderer processes, so the target id changes.
  // Wait for a chart target that wasn't there before the pick.
  let chartTarget = null;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    const resp = await fetch(await cdpHttpUrl('/json/list', { host: CDP_HOST, port: CDP_PORT }));
    const targets = await resp.json();
    chartTarget = targets.find(x =>
      x.type === 'page' && /tradingview\.com\/chart/i.test(x.url) && !chartIdsBefore.has(x.id)
    ) || targets.find(x => x.id === landing.id && /tradingview\.com\/chart/i.test(x.url)) || null;
    if (chartTarget) break;
  }
  if (!chartTarget) throw new Error(`Picked "${picked}" but no new chart target appeared.`);

  // Give the chart a moment to boot, then follow it.
  await new Promise(r => setTimeout(r, 2000));
  await reconnectTo(chartTarget.id);
  return {
    success: true,
    action: wantNew ? 'new_layout_created' : 'layout_opened_in_new_tab',
    layout: picked,
    chart_id: chartTarget.url.match(/\/chart\/([^/?]+)/)?.[1] || null,
  };
}

/**
 * Close the currently active tab by clicking its close button in the shell.
 */
export async function closeTab() {
  const before = await withShell((evalIn) => evalIn(`document.querySelectorAll('.tabs-container .tab').length`));
  if (before <= 1) {
    throw new Error('Cannot close the last tab. Use tv_launch to restart TradingView instead.');
  }

  const result = await withShell(async (evalIn) => {
    const clicked = await evalIn(`
      (function() {
        var active = document.querySelector('.tabs-container .tab.active') || document.querySelectorAll('.tabs-container .tab')[0];
        if (!active) return false;
        // The close container div has no handler — the real clickable is the button inside it.
        var close = active.querySelector('[class*="close"] button') || active.querySelector('button[class*="close"]') || active.querySelector('[class*="close"]');
        if (!close) return false;
        close.click();
        return true;
      })()
    `);
    if (!clicked) throw new Error('Close button not found on the active tab.');
    await new Promise(r => setTimeout(r, 1000));
    return evalIn(`document.querySelectorAll('.tabs-container .tab').length`);
  });

  // Our cached CDP client may have been attached to the closed tab — re-resolve.
  try { await getClient(); } catch { /* next tool call will reconnect */ }

  return { success: result < before, action: 'tab_closed', tabs_before: before, tabs_after: result };
}

/**
 * Switch to a chart tab by index (from tab_list). Clicks the corresponding
 * tab in the shell window so the switch is visible, verifies the desired
 * chart target actually became visible, then re-attaches the CDP client so
 * subsequent reads follow it.
 */
export async function switchTab({ index }) {
  const tabs = await list();
  const idx = Number(index);

  if (idx >= tabs.tab_count) {
    throw new Error(`Tab index ${idx} out of range (have ${tabs.tab_count} tabs)`);
  }

  const target = tabs.tabs[idx];

  // Preferred path: the shell tab bar tells us exactly which tab is active, so click the
  // wanted one and verify. (document.visibilityState alone can report the wrong tab.)
  if (typeof target.active === 'boolean') {
    const isActive = async () => (await list()).tabs.find(t => t.id === target.id)?.active === true;
    if (!target.active) {
      await withShell(async (evalIn) => {
        await evalIn(`document.querySelectorAll('.tabs-container .tab')[${target.shell_index}].click()`);
      });
      let confirmed = false;
      for (let i = 0; i < 10 && !confirmed; i++) {
        await new Promise(r => setTimeout(r, 300));
        confirmed = await isActive();
      }
      if (!confirmed) throw new Error(`Clicked tab ${idx} but it did not become the active tab.`);
    }
    try { await reconnectTo(target.id); }
    catch (e) { throw new Error(`Tab is active but failed to re-attach CDP to it: ${e.message}`); }
    // Re-verify after attaching: the user (or another call) may have switched tabs meanwhile.
    if (!(await isActive())) throw new Error(`Tab ${idx} stopped being the active tab while attaching; try again.`);
    return { success: true, action: 'switched', index: idx, tab_id: target.id, chart_id: target.chart_id, layout: target.layout, visually_switched: true };
  }

  if (!(await isTargetVisible(target.id))) {
    const clicked = await withShell(async (evalIn) => {
      const count = await evalIn(`document.querySelectorAll('.tabs-container .tab').length`);
      // Try the same ordinal first (shell order usually matches), then the rest.
      const order = [...new Set([Math.min(idx, count - 1), ...Array.from({ length: count }, (_, k) => k)])];
      for (const k of order) {
        await evalIn(`document.querySelectorAll('.tabs-container .tab')[${k}].click()`);
        await new Promise(r => setTimeout(r, 400));
        if (await isTargetVisible(target.id)) return k;
      }
      return null;
    });
    if (clicked === null) {
      throw new Error(`Clicked through all shell tabs but chart ${target.chart_id} never became visible.`);
    }
  }

  // Re-attach the cached CDP client so subsequent reads follow the switch.
  try {
    await reconnectTo(target.id);
  } catch (e) {
    throw new Error(`Tab is visible but failed to re-attach CDP to it: ${e.message}`);
  }

  return { success: true, action: 'switched', index: idx, tab_id: target.id, chart_id: target.chart_id, visually_switched: true };
}
