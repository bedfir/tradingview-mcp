import { register } from '../router.js';
import { createBrief, MAX_BRIEF_SYMBOLS } from '../../core/brief.js';

function integer(options, name, label, min, max) {
  const value = options[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error('--' + label + ' requires a decimal integer between ' + min + ' and ' + max);
  }
  return Number(value);
}

export function createBriefCommand({ brief = createBrief } = {}) {
  return {
    description: 'Multi-symbol brief ranked by change: tv brief ES1! NQ1! MES1! [--timeframe D] [--count 20] [--indicators] [--output-dir DIR]',
    options: {
      timeframe: { type: 'string', short: 't', description: 'Timeframe for every symbol (default: current)' },
      count: { type: 'string', short: 'n', description: 'Bars for the change summary (default 20, from 1 to 500)' },
      indicators: { type: 'boolean', description: 'Include indicator values for each symbol' },
      settle: { type: 'string', description: 'Extra wait in ms after each symbol loads (default 1000, 0 to 10000)' },
      'output-dir': { type: 'string', short: 'o', description: 'Existing folder where each symbol snapshot is saved as a new JSON file (never overwrites)' },
    },
    handler: (options, positionals = []) => {
      try {
        const allowed = new Set(['timeframe', 'count', 'indicators', 'settle', 'output-dir']);
        for (const name of Object.keys(options)) if (!allowed.has(name)) throw new Error('Unknown brief option: --' + name);
        if (positionals.length < 1 || positionals.length > MAX_BRIEF_SYMBOLS) {
          throw new Error('Usage: tv brief SYMBOL [SYMBOL ...] (1 to ' + MAX_BRIEF_SYMBOLS + ' symbols)');
        }
        if (options.indicators !== undefined && typeof options.indicators !== 'boolean') throw new Error('--indicators is a boolean flag');
        for (const name of ['timeframe', 'output-dir']) {
          if (options[name] !== undefined && (typeof options[name] !== 'string' || options[name].startsWith('-'))) {
            throw new Error('--' + name + ' requires a value, not another option');
          }
        }
        return brief({
          symbols: positionals,
          timeframe: options.timeframe,
          count: integer(options, 'count', 'count', 1, 500),
          settle_ms: integer(options, 'settle', 'settle', 0, 10000),
          include_indicators: options.indicators === true,
          output_dir: options['output-dir'],
        });
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('brief', createBriefCommand());