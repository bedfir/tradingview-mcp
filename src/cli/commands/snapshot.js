import { register } from '../router.js';
import { createSnapshot } from '../../core/snapshot.js';
import { prepareSnapshotOutput, saveSnapshot } from '../../core/snapshot_store.js';
import { createPaneSnapshots } from '../../core/snapshot_panes.js';

export function createSnapshotCommand({ snapshot = createSnapshot, paneSnapshots = createPaneSnapshots, prepareOutput = prepareSnapshotOutput, save = saveSnapshot } = {}) {
  return {
    description: 'Read the active chart context, quote, OHLCV summary and indicator values as JSON',
    options: {
      count: { type: 'string', short: 'n', description: 'OHLCV bars (default 100, from 1 to 500)' },
      'no-ohlcv': { type: 'boolean', description: 'Omit the OHLCV summary' },
      'no-indicators': { type: 'boolean', description: 'Omit indicator values' },
      panes: { type: 'string', description: 'active (default) or all: read every pane of a multi-chart layout (the focused pane is restored; cannot be combined with --output)' },
      output: { type: 'string', short: 'o', description: 'Save UTF-8 JSON to a new file; never overwrite existing files' },
    },
    handler: (options, positionals = []) => {
      if (positionals.length) throw new Error('snapshot takes no positional arguments. Use tv snapshot --help.');
      const allowed = new Set(['count', 'no-ohlcv', 'no-indicators', 'output', 'panes']);
      for (const name of Object.keys(options)) {
        if (!allowed.has(name)) throw new Error('Unknown snapshot option: --' + name);
      }
      for (const name of ['no-ohlcv', 'no-indicators']) {
        if (options[name] !== undefined && typeof options[name] !== 'boolean') {
          throw new Error('--' + name + ' is a boolean flag');
        }
      }
      if (options.count !== undefined && (typeof options.count !== 'string' || !/^\d+$/.test(options.count))) {
        throw new Error('--count requires a decimal integer between 1 and 500');
      }
      if (typeof options.output === 'string' && options.output.startsWith('-')) {
        throw new Error('--output requires a file path, not another option. Use ./-name for a filename starting with a dash.');
      }
      if (options.panes !== undefined && !['active', 'all'].includes(options.panes)) throw new Error('--panes must be active or all');
      const allPanes = options.panes === 'all';
      if (allPanes && options.output !== undefined) {
        const error = new Error('--output saves one chart snapshot; it cannot be combined with --panes all. Run tv snapshot once per pane (focus it first) to save each.');
        error.exitCode = 1;
        throw error;
      }
      let output;
      try { output = options.output === undefined ? undefined : prepareOutput(options.output); }
      catch (error) { error.exitCode = 1; throw error; }
      const collect = allPanes ? paneSnapshots : snapshot;
      const collected = collect({
        count: options.count === undefined ? 100 : Number(options.count),
        include_ohlcv: !options['no-ohlcv'],
        include_indicators: !options['no-indicators'],
      });
      if (output === undefined) return collected;
      return Promise.resolve(collected).then((report) => {
        try {
          const saved = save({ report, output });
          return { ...report, saved_to: saved.path, ...(saved.cleanup_warning ? { save_warning: saved.cleanup_warning } : {}) };
        } catch (error) { error.exitCode = 1; throw error; }
      });
    },
  };
}

register('snapshot', createSnapshotCommand());
