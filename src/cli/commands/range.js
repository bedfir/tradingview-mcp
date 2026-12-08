import { resolve } from 'node:path';
import { register } from '../router.js';
import { getRangeReport } from '../../core/range.js';
import { prepareRangeOutput, saveRangeReport, readRangeArchive } from '../../core/range_store.js';

export function createRangeCommand({ range = getRangeReport, save = saveRangeReport, read = readRangeArchive } = {}) {
  return {
    description: 'Measure a drawn range: tv range-report [ENTITY_ID] [--output FILE], or read a saved report offline: tv range-report --input FILE',
    options: {
      output: { type: 'string', short: 'o', description: 'Save a new versioned range archive; never overwrites' },
      input: { type: 'string', short: 'i', description: 'Read an existing range archive offline; no TradingView connection' },
    },
    handler: (options, positionals = []) => {
      let output;
      try {
        for (const name of Object.keys(options)) {
          if (!['input', 'output'].includes(name)) throw new Error('Unknown range-report option: --' + name);
        }
        if (positionals.length > 1) throw new Error('Usage: tv range-report [ENTITY_ID] [--output FILE] | tv range-report --input FILE');
        for (const name of ['input', 'output']) {
          if (options[name] !== undefined && (typeof options[name] !== 'string' || !options[name].trim() || options[name].startsWith('-'))) {
            throw new Error('--' + name + ' requires a nonempty file path, not another option');
          }
        }
        if (options.input !== undefined) {
          if (options.output !== undefined || positionals.length) throw new Error('--input cannot be combined with --output or an entity ID');
          return { ...read(options.input), success: true, read_from: resolve(options.input) };
        }
        if (options.output !== undefined) output = prepareRangeOutput(options.output);
      } catch (error) { error.exitCode = 1; throw error; }
      // Collection errors retain the router's connection-failure exit code.
      const result = range({ entity_id: positionals[0] });
      if (output === undefined) return result;
      return Promise.resolve(result).then(report => {
        try {
          const saved = save({ report, output });
          return { ...report, saved_to: saved.path, archived_at: saved.archived_at,
            ...(saved.cleanup_warning ? { save_warning: saved.cleanup_warning } : {}) };
        } catch (error) { error.exitCode = 1; throw error; }
      });
    },
  };
}

register('range-report', createRangeCommand());
