/**
 * Core UI automation logic.
 */
import { evaluate, evaluateAsync, getClient, safeString } from '../connection.js';

export async function click({ by, value }) {
  const escaped = JSON.stringify(value);
  const result = await evaluate(`
    (function() {
      var by = ${JSON.stringify(by)};
      var value = ${escaped};
      var el = null;
      if (by === 'aria-label') el = document.querySelector('[aria-label="' + value.replace(/"/g, '\\\\"') + '"]');
      else if (by === 'data-name') el = document.querySelector('[data-name="' + value.replace(/"/g, '\\\\"') + '"]');
      else if (by === 'text') {
        var candidates = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"]');
        for (var i = 0; i < candidates.length; i++) {
          var text = candidates[i].textContent.trim();
          if (text === value || text.toLowerCase() === value.toLowerCase()) { el = candidates[i]; break; }
        }
      } else if (by === 'class-contains') el = document.querySelector('[class*="' + value.replace(/"/g, '\\\\"') + '"]');
      if (!el) return { found: false };
      el.click();
      return { found: true, tag: el.tagName.toLowerCase(), text: (el.textContent || '').trim().substring(0, 80), aria_label: el.getAttribute('aria-label') || null, data_name: el.getAttribute('data-name') || null };
    })()
  `);
  if (!result || !result.found) throw new Error('No matching element found for ' + by + '="' + value + '"');
  return { success: true, clicked: result };
}

export async function openPanel({ panel, action }) {
  const isBottomPanel = panel === 'pine-editor' || panel === 'strategy-tester';
  if (isBottomPanel) {
    const widgetName = panel === 'pine-editor' ? 'pine-editor' : 'backtesting';
    const result = await evaluate(`
      (function() {
        var bwb = window.TradingView && window.TradingView.bottomWidgetBar;
        if (!bwb) return { error: 'bottomWidgetBar not available' };
        var panel = ${JSON.stringify(panel)};
        var widgetName = ${JSON.stringify(widgetName)};
        var action = ${JSON.stringify(action)};
        var bottomArea = document.querySelector('[class*="layout__area--bottom"]');
        var isOpen = !!(bottomArea && bottomArea.offsetHeight > 50);
        if (panel === 'pine-editor') { var monacoEl = document.querySelector('.monaco-editor.pine-editor-monaco'); isOpen = isOpen && !!monacoEl; }
        if (panel === 'strategy-tester') { var stratPanel = document.querySelector('[data-name="backtesting"]') || document.querySelector('[class*="strategyReport"]'); isOpen = isOpen && !!(stratPanel && stratPanel.offsetParent); }
        var performed = 'none';
        if (action === 'open' || (action === 'toggle' && !isOpen)) {
          if (panel === 'pine-editor') { if (typeof bwb.activateScriptEditorTab === 'function') bwb.activateScriptEditorTab(); else if (typeof bwb.showWidget === 'function') bwb.showWidget(widgetName); }
          else { if (typeof bwb.showWidget === 'function') bwb.showWidget(widgetName); }
          performed = 'opened';
        } else if (action === 'close' || (action === 'toggle' && isOpen)) {
          // hideWidget(name) was removed in newer TradingView builds; fall back to
          // close() (minimizes the bottom panel) and then hide() (hides the bar).
          if (typeof bwb.hideWidget === 'function') bwb.hideWidget(widgetName);
          else if (typeof bwb.close === 'function') bwb.close();
          else if (typeof bwb.hide === 'function') bwb.hide();
          performed = 'closed';
        }
        return { was_open: isOpen, performed: performed };
      })()
    `);
    if (result && result.error) throw new Error(result.error);
    return { success: true, panel, action, was_open: result?.was_open ?? false, performed: result?.performed ?? 'unknown' };
  } else {
    // Newer TV builds renamed the right-rail buttons (watchlist is now
    // data-name="base", aria "Watchlist, details, and news"; alerts is
    // data-name="alerts") — keep legacy selectors as fallbacks.
    const selectorMap = {
      'watchlist': { dataNames: ['base-watchlist-widget-button', 'base'], ariaLabels: ['Watchlist', 'Watchlist, details, and news'] },
      'alerts': { dataNames: ['alerts-button', 'alerts'], ariaLabels: ['Alerts'] },
      'trading': { dataNames: ['trading-button'], ariaLabels: ['Trading Panel'] },
    };
    const sel = selectorMap[panel];
    const result = await evaluate(`
      (function() {
        var dataNames = ${JSON.stringify(sel.dataNames)};
        var ariaLabels = ${JSON.stringify(sel.ariaLabels)};
        var action = ${JSON.stringify(action)};
        var btn = null;
        for (var d = 0; d < dataNames.length && !btn; d++) btn = document.querySelector('[data-name="' + dataNames[d] + '"]');
        for (var a = 0; a < ariaLabels.length && !btn; a++) btn = document.querySelector('[aria-label="' + ariaLabels[a] + '"]');
        if (!btn) return { error: 'Button not found for panel: ' + ${JSON.stringify(panel)} };
        var isActive = btn.getAttribute('aria-pressed') === 'true' || btn.classList.contains('isActive') || btn.classList.toString().indexOf('active') !== -1 || btn.classList.toString().indexOf('Active') !== -1;
        var rightArea = document.querySelector('[class*="layout__area--right"]');
        var sidebarOpen = !!(rightArea && rightArea.offsetWidth > 50);
        var isOpen = isActive && sidebarOpen;
        var performed = 'none';
        if (action === 'open' && !isOpen) { btn.click(); performed = 'opened'; }
        else if (action === 'close' && isOpen) { btn.click(); performed = 'closed'; }
        else if (action === 'toggle') { btn.click(); performed = isOpen ? 'closed' : 'opened'; }
        else { performed = isOpen ? 'already_open' : 'already_closed'; }
        return { was_open: isOpen, performed: performed };
      })()
    `);
    if (result && result.error) throw new Error(result.error);
    return { success: true, panel, action, was_open: result?.was_open ?? false, performed: result?.performed ?? 'unknown' };
  }
}

export async function fullscreen() {
  const result = await evaluate(`
    (function() {
      var btn = document.querySelector('[data-name="header-toolbar-fullscreen"]');
      if (!btn) return { found: false };
      btn.click();
      return { found: true };
    })()
  `);
  if (!result || !result.found) throw new Error('Fullscreen button not found');
  return { success: true, action: 'fullscreen_toggled' };
}

export async function layoutList({ _deps } = {}) {
  const d = { evaluateAsync, ..._deps };
  const layouts = await d.evaluateAsync(`
    new Promise(function(resolve) {
      try {
        window.TradingViewApi.getSavedCharts(function(charts) {
          if (!charts || !Array.isArray(charts)) { resolve({layouts: [], source: 'internal_api', error: 'getSavedCharts returned no data'}); return; }
          var result = charts.map(function(c) { return { id: c.id != null ? c.id : (c.chartId != null ? c.chartId : null), name: c.name || c.title || 'Untitled', symbol: c.symbol || null, resolution: c.resolution || null, modified: c.timestamp || c.modified || null, url: c.url || null, favorite: !!c.favorite }; });
          resolve({layouts: result, source: 'internal_api'});
        });
        setTimeout(function() { resolve({layouts: [], source: 'internal_api', error: 'getSavedCharts timed out'}); }, 5000);
      } catch(e) { resolve({layouts: [], source: 'internal_api', error: e.message}); }
    })
  `);
  return { success: true, layout_count: layouts?.layouts?.length || 0, source: layouts?.source, layouts: layouts?.layouts || [], error: layouts?.error };
}

// Browser-side helper (as source text): resolve a saved chart by ID (numeric or short url id),
// then exact name, then a partial name that matches exactly one layout. Returns
// { match } or { match: null } or { error } when the target is ambiguous. Shared by every tool
// that targets a layout by name/ID, because some of them write to the account.
const FIND_SAVED_CHART_JS = `
  function findSavedChart(charts, target) {
    var lower = String(target).toLowerCase();
    var nameOf = function(c) { return String(c.name || c.title || ''); };
    var idOf = function(c) { return String(c.id != null ? c.id : (c.chartId != null ? c.chartId : '')); };
    var listNames = function(arr) { return arr.map(function(c) { return '"' + nameOf(c) + '"'; }).join(', '); };
    var byId = null, exact = [], partial = [], i;
    for (i = 0; i < charts.length; i++) {
      if (!byId && (idOf(charts[i]) === target || charts[i].url === target)) byId = charts[i];
      var nm = nameOf(charts[i]).toLowerCase();
      if (nm === lower) exact.push(charts[i]); else if (nm.indexOf(lower) !== -1) partial.push(charts[i]);
    }
    if (byId) {
      if (exact.length && exact.indexOf(byId) === -1) return { error: 'Ambiguous target "' + target + '": it is the ID of one layout and the exact name of another. Use a different identifier.' };
      return { match: byId };
    }
    if (exact.length === 1) return { match: exact[0] };
    if (exact.length > 1) return { error: 'Several layouts are named "' + target + '"; use the ID instead.' };
    if (/^\\d+$/.test(target)) return { match: null };
    if (partial.length === 1) return { match: partial[0] };
    if (partial.length > 1) return { error: 'Layout name "' + target + '" is ambiguous (matches ' + listNames(partial) + '); use a more specific name or the ID.' };
    return { match: null };
  }
`;
export async function layoutSwitch({ name, _deps } = {}) {
  const d = { evaluateAsync, evaluate, ..._deps };
  if (!String(name ?? '').trim()) throw new Error('name is required (layout name or ID)');
  const escaped = JSON.stringify(String(name ?? ''));
  // Recent TradingView builds expect loadChartFromServer() to receive the saved-chart object
  // (it reads `.url`), not an ID, so always resolve the object from getSavedCharts first.
  const result = await d.evaluateAsync(`
    new Promise(function(resolve) {
      try {
        var target = ${escaped};
        ${FIND_SAVED_CHART_JS}
        window.TradingViewApi.getSavedCharts(function(charts) {
          if (!charts || !Array.isArray(charts)) { resolve({success: false, error: 'getSavedCharts returned no data', source: 'internal_api'}); return; }
          var nameOf = function(c) { return String(c.name || c.title || ''); };
          var found = findSavedChart(charts, target);
          if (found.error) { resolve({ success: false, error: found.error }); return; }
          var match = found.match;
          if (!match) { resolve({success: false, error: 'Layout "' + target + '" not found.', source: 'internal_api'}); return; }
          window.TradingViewApi.loadChartFromServer(match);
          resolve({success: true, method: 'loadChartFromServer', id: match.id, name: nameOf(match), source: 'internal_api'});
        });
        setTimeout(function() { resolve({success: false, error: 'getSavedCharts timed out', source: 'internal_api'}); }, 5000);
      } catch(e) { resolve({success: false, error: e.message, source: 'internal_api'}); }
    })
  `);
  if (!result?.success) throw new Error(result?.error || 'Unknown error switching layout');
  // Handle "unsaved changes" confirmation dialog
  await new Promise(r => setTimeout(r, 500));
  const dismissed = await d.evaluate(`
    (function() {
      var btns = document.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) {
        var text = btns[i].textContent.trim();
        if (/open anyway|don't save|discard/i.test(text)) {
          btns[i].click();
          return true;
        }
      }
      return false;
    })()
  `);

  if (dismissed) await new Promise(r => setTimeout(r, 1000));
  return { success: true, layout: result.name || name, layout_id: result.id, source: result.source, action: 'switched', unsaved_dialog_dismissed: dismissed };
}

/**
 * Mark a saved layout as a favorite (or remove it). Targets the layout by name or ID and sets
 * the state explicitly, so calling it twice is harmless. Uses TradingView's own endpoint
 * through the load-chart service, so the change is stored on the account.
 */
export async function layoutFavorite({ name, favorite = true, _deps } = {}) {
  const d = { evaluateAsync, ..._deps };
  const wanted = String(name ?? '').trim();
  if (!wanted) throw new Error('name is required (layout name or ID)');
  // Only an explicit false (or the strings 'false'/'0') removes a favorite.
  const flag = !(favorite === false || favorite === 0 || favorite === 'false' || favorite === '0');
  const result = await d.evaluateAsync(`
    new Promise(function(resolve) {
      try {
        var target = ${safeString(wanted)};
        var flag = ${flag ? 'true' : 'false'};
        ${FIND_SAVED_CHART_JS}
        var svc = window.TradingViewApi._loadChartService;
        if (!svc || typeof svc._changeFavoriteState !== 'function') {
          resolve({ success: false, error: 'Favorite API not available in this TradingView build' });
          return;
        }
        setTimeout(function() { resolve({ success: false, error: 'getSavedCharts timed out' }); }, 8000);
        window.TradingViewApi.getSavedCharts(function(charts) {
          if (!charts || !Array.isArray(charts)) { resolve({ success: false, error: 'getSavedCharts returned no data' }); return; }
          var found = findSavedChart(charts, target);
          if (found.error) { resolve({ success: false, error: found.error }); return; }
          var match = found.match;
          if (!match) { resolve({ success: false, error: 'Layout "' + target + '" not found.' }); return; }
          var info = { layout_id: match.id, name: String(match.name || match.title || ''), favorite: flag };
          if (!!match.favorite === flag) { info.success = true; info.changed = false; resolve(info); return; }
          var map = {}; map[match.id] = flag;
          svc._changeFavoriteState(map, match.id, match.image_url).then(function() {
            info.success = true; info.changed = true; resolve(info);
          }).catch(function(e) {
            resolve({ success: false, error: 'Favorite request failed: ' + (e && (e.status || e.message) || 'unknown') });
          });
        });
      } catch (e) { resolve({ success: false, error: e.message }); }
    })
  `);
  if (!result?.success) throw new Error(result?.error || 'Unknown error changing favorite');
  return { ...result, action: flag ? 'favorited' : 'unfavorited' };
}
const MAX_LAYOUT_NAME_LENGTH = 120;

/**
 * Rename a saved layout and save it. Renames the active layout, or first switches
 * to `name` (a layout name or numeric ID) when it is not the active one.
 *
 * Uses TradingView's internal rename controller, so no dialog is shown.
 */
function validateNewLayoutName(new_name) {
  const newName = typeof new_name === 'string' ? new_name.trim() : '';
  if (!newName) throw new Error('new_name is required');
  if (newName.length > MAX_LAYOUT_NAME_LENGTH) throw new Error(`new_name is too long (max ${MAX_LAYOUT_NAME_LENGTH} characters)`);
  if (/[\u0000-\u001f\u007f]/.test(newName)) throw new Error('new_name must not contain control characters');
  return newName;
}

/** Make `name` (layout name or numeric ID) the active layout, switching only when it is not already. */
async function activateLayout(name, d) {
  {
    const wanted = String(name).trim();
    const current = await d.evaluate(`
      (function() {
        var m = window.TradingViewApi._saveChartService._chartWidgetCollection.metaInfo;
        return { id: String(m.uid.value()), name: String(m.name.value()) };
      })()
    `);
    const isCurrent = current && (current.id === wanted || current.name.toLowerCase() === wanted.toLowerCase());
    if (!isCurrent) {
      const switched = await d.layoutSwitch({ name: wanted });
      // layoutSwitch may resolve a partial name to the real layout; wait for exactly that one.
      const resolvedName = String(switched?.layout || '').toLowerCase();
      const resolvedId = switched?.layout_id ? String(switched.layout_id) : '';
      let ready = false;
      for (let i = 0; i < 40 && !ready; i++) {
        await d.sleep(250);
        ready = await d.evaluate(`(function() {
          try {
            var m = window.TradingViewApi._saveChartService._chartWidgetCollection.metaInfo;
            var id = String(m.uid.value()), nm = String(m.name.value()).toLowerCase();
            var rid = ${safeString(resolvedId)}, rnm = ${safeString(resolvedName)};
            return id === ${safeString(wanted)} || nm === ${safeString(wanted.toLowerCase())} || (rid !== '' && id === rid) || (rnm !== '' && nm === rnm);
          } catch (e) { return false; }
        })()`);
      }
      if (!ready) throw new Error(`Layout "${wanted}" did not become active`);
    }
  }
}

export async function layoutRename({ name, new_name, _deps } = {}) {
  const d = { evaluate, evaluateAsync, layoutSwitch, sleep: (ms) => new Promise(r => setTimeout(r, ms)), ..._deps };
  const newName = validateNewLayoutName(new_name);
  if (name) await activateLayout(name, d);

  const result = await d.evaluateAsync(`
    new Promise(function(resolve) {
      try {
        var target = ${safeString(newName)};
        var svc = window.TradingViewApi._saveChartService;
        var meta = svc._chartWidgetCollection.metaInfo;
        var previous = String(meta.name.value());
        var id = String(meta.uid.value());
        var rc = svc.getRenameController && svc.getRenameController();
        if (!rc || typeof rc._doSaveCurrentLayout !== 'function') {
          resolve({ success: false, error: 'Rename controller not available in this TradingView build' });
          return;
        }
        rc._doSaveCurrentLayout(target);
        var tries = 0;
        var iv = setInterval(function() {
          tries++;
          var cur, saved;
          try { cur = String(meta.name.value()); saved = !svc.hasChanges(); }
          catch (err) { clearInterval(iv); resolve({ success: false, layout_id: id, previous_name: previous, error: 'Save check failed: ' + err.message }); return; }
          if (cur === target && saved) { clearInterval(iv); resolve({ success: true, layout_id: id, previous_name: previous, name: cur }); }
          else if (tries >= 40) {
            clearInterval(iv);
            resolve({ success: false, layout_id: id, previous_name: previous, error: cur === target ? 'Renamed in the editor but the save was not confirmed' : 'Rename did not complete (name is "' + cur + '")' });
          }
        }, 250);
      } catch (e) { resolve({ success: false, error: e.message }); }
    })
  `);
  if (!result?.success) throw new Error(result?.error || 'Unknown error renaming layout');
  return { ...result, action: 'renamed' };
}

/**
 * Duplicate a layout under a new name, without any dialog. Clones the active layout, or first
 * switches to `name` (a layout name or numeric ID). The copy becomes the active layout and the
 * source layout is left untouched. Uses TradingView's internal save-as controller.
 */
export async function layoutClone({ name, new_name, _deps } = {}) {
  const d = { evaluate, evaluateAsync, layoutSwitch, sleep: (ms) => new Promise(r => setTimeout(r, ms)), ..._deps };
  const newName = validateNewLayoutName(new_name);
  if (name) await activateLayout(name, d);

  const result = await d.evaluateAsync(`
    new Promise(function(resolve) {
      try {
        var target = ${safeString(newName)};
        var svc = window.TradingViewApi._saveChartService;
        var meta = svc._chartWidgetCollection.metaInfo;
        var sourceName = String(meta.name.value());
        var sourceId = String(meta.uid.value());
        var ctl = svc.getSaveAsController && svc.getSaveAsController();
        if (!ctl || typeof ctl._doCloneCurrentLayout !== 'function') {
          resolve({ success: false, error: 'Clone controller not available in this TradingView build' });
          return;
        }
        ctl._doCloneCurrentLayout(target);
        var tries = 0;
        var iv = setInterval(function() {
          tries++;
          var cur, id, saved;
          try { cur = String(meta.name.value()); id = String(meta.uid.value()); saved = !svc.hasChanges(); }
          catch (err) { clearInterval(iv); resolve({ success: false, source_layout_id: sourceId, source_name: sourceName, error: 'Clone check failed: ' + err.message }); return; }
          if (cur === target && id !== sourceId && saved) {
            clearInterval(iv);
            resolve({ success: true, source_layout_id: sourceId, source_name: sourceName, layout_id: id, name: cur });
          } else if (tries >= 60) {
            clearInterval(iv);
            resolve({ success: false, source_layout_id: sourceId, source_name: sourceName, error: 'Clone did not complete (active layout is "' + cur + '")' });
          }
        }, 250);
      } catch (e) { resolve({ success: false, error: e.message }); }
    })
  `);
  if (!result?.success) throw new Error(result?.error || 'Unknown error cloning layout');
  return { ...result, action: 'cloned' };
}
export async function keyboard({ key, modifiers }) {
  const c = await getClient();
  let mod = 0;
  if (modifiers) {
    if (modifiers.includes('alt')) mod |= 1;
    if (modifiers.includes('ctrl')) mod |= 2;
    if (modifiers.includes('meta')) mod |= 4;
    if (modifiers.includes('shift')) mod |= 8;
  }
  const keyMap = {
    'Enter': { code: 'Enter', vk: 13 }, 'Escape': { code: 'Escape', vk: 27 }, 'Tab': { code: 'Tab', vk: 9 },
    'Backspace': { code: 'Backspace', vk: 8 }, 'Delete': { code: 'Delete', vk: 46 },
    'ArrowUp': { code: 'ArrowUp', vk: 38 }, 'ArrowDown': { code: 'ArrowDown', vk: 40 },
    'ArrowLeft': { code: 'ArrowLeft', vk: 37 }, 'ArrowRight': { code: 'ArrowRight', vk: 39 },
    'Space': { code: 'Space', vk: 32 }, 'Home': { code: 'Home', vk: 36 }, 'End': { code: 'End', vk: 35 },
    'PageUp': { code: 'PageUp', vk: 33 }, 'PageDown': { code: 'PageDown', vk: 34 },
    'F1': { code: 'F1', vk: 112 }, 'F2': { code: 'F2', vk: 113 }, 'F5': { code: 'F5', vk: 116 },
  };
  const mapped = keyMap[key] || { code: 'Key' + key.toUpperCase(), vk: key.toUpperCase().charCodeAt(0) };
  await c.Input.dispatchKeyEvent({ type: 'keyDown', modifiers: mod, key, code: mapped.code, windowsVirtualKeyCode: mapped.vk });
  await c.Input.dispatchKeyEvent({ type: 'keyUp', key, code: mapped.code });
  return { success: true, key, modifiers: modifiers || [] };
}

export async function typeText({ text }) {
  const c = await getClient();
  await c.Input.insertText({ text });
  return { success: true, typed: text.substring(0, 100), length: text.length };
}

export async function hover({ by, value }) {
  const coords = await evaluate(`
    (function() {
      var by = ${JSON.stringify(by)};
      var value = ${JSON.stringify(value)};
      var el = null;
      if (by === 'aria-label') {
        el = document.querySelector('[aria-label="' + value.replace(/"/g, '\\\\"') + '"]');
        if (!el) el = document.querySelector('[aria-label*="' + value.replace(/"/g, '\\\\"') + '"]');
      }
      else if (by === 'data-name') el = document.querySelector('[data-name="' + value.replace(/"/g, '\\\\"') + '"]');
      else if (by === 'text') {
        var candidates = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"], span, div');
        for (var i = 0; i < candidates.length; i++) { var text = candidates[i].textContent.trim(); if (text === value || text.toLowerCase() === value.toLowerCase()) { el = candidates[i]; break; } }
      } else if (by === 'class-contains') el = document.querySelector('[class*="' + value.replace(/"/g, '\\\\"') + '"]');
      if (!el) return null;
      var rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, tag: el.tagName.toLowerCase() };
    })()
  `);
  if (!coords) throw new Error('Element not found for ' + by + '="' + value + '"');
  const c = await getClient();
  await c.Input.dispatchMouseEvent({ type: 'mouseMoved', x: coords.x, y: coords.y });
  return { success: true, hovered: { by, value, tag: coords.tag, x: coords.x, y: coords.y } };
}

export async function scroll({ direction, amount }) {
  const c = await getClient();
  const px = amount || 300;
  const center = await evaluate(`
    (function() {
      var el = document.querySelector('[data-name="pane-canvas"]') || document.querySelector('[class*="chart-container"]') || document.querySelector('canvas');
      if (!el) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      var rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()
  `);
  let deltaX = 0, deltaY = 0;
  if (direction === 'up') deltaY = -px; else if (direction === 'down') deltaY = px;
  else if (direction === 'left') deltaX = -px; else if (direction === 'right') deltaX = px;
  await c.Input.dispatchMouseEvent({ type: 'mouseWheel', x: center.x, y: center.y, deltaX, deltaY });
  return { success: true, direction, amount: px };
}

export async function mouseClick({ x, y, button, double_click }) {
  const c = await getClient();
  const btn = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
  const btnNum = btn === 'right' ? 2 : btn === 'middle' ? 1 : 0;
  await c.Input.dispatchMouseEvent({ type: 'mouseMoved', x, y });
  await c.Input.dispatchMouseEvent({ type: 'mousePressed', x, y, button: btn, buttons: btnNum, clickCount: 1 });
  await c.Input.dispatchMouseEvent({ type: 'mouseReleased', x, y, button: btn });
  if (double_click) {
    await new Promise(r => setTimeout(r, 50));
    await c.Input.dispatchMouseEvent({ type: 'mousePressed', x, y, button: btn, buttons: btnNum, clickCount: 2 });
    await c.Input.dispatchMouseEvent({ type: 'mouseReleased', x, y, button: btn });
  }
  return { success: true, x, y, button: btn, double_click: !!double_click };
}

export async function findElement({ query, strategy }) {
  const strat = strategy || 'text';
  const results = await evaluate(`
    (function() {
      var query = ${JSON.stringify(query)};
      var strategy = ${JSON.stringify(strat)};
      var results = [];
      if (strategy === 'css') {
        var els = document.querySelectorAll(query);
        for (var i = 0; i < Math.min(els.length, 20); i++) {
          var rect = els[i].getBoundingClientRect();
          results.push({ tag: els[i].tagName.toLowerCase(), text: (els[i].textContent || '').trim().substring(0, 80), aria_label: els[i].getAttribute('aria-label') || null, data_name: els[i].getAttribute('data-name') || null, x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: els[i].offsetParent !== null });
        }
      } else if (strategy === 'aria-label') {
        var els = document.querySelectorAll('[aria-label*="' + query.replace(/"/g, '\\\\"') + '"]');
        for (var i = 0; i < Math.min(els.length, 20); i++) {
          var rect = els[i].getBoundingClientRect();
          results.push({ tag: els[i].tagName.toLowerCase(), text: (els[i].textContent || '').trim().substring(0, 80), aria_label: els[i].getAttribute('aria-label') || null, data_name: els[i].getAttribute('data-name') || null, x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: els[i].offsetParent !== null });
        }
      } else {
        var all = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"], input, select, label, span, div, h1, h2, h3, h4');
        for (var i = 0; i < all.length; i++) {
          var text = all[i].textContent.trim();
          if (text.toLowerCase().indexOf(query.toLowerCase()) !== -1 && text.length < 200) {
            var rect = all[i].getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              results.push({ tag: all[i].tagName.toLowerCase(), text: text.substring(0, 80), aria_label: all[i].getAttribute('aria-label') || null, data_name: all[i].getAttribute('data-name') || null, x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: all[i].offsetParent !== null });
              if (results.length >= 20) break;
            }
          }
        }
      }
      return results;
    })()
  `);
  return { success: true, query, strategy: strat, count: results?.length || 0, elements: results || [] };
}

export async function uiEvaluate({ expression }) {
  const result = await evaluate(expression);
  return { success: true, result };
}
