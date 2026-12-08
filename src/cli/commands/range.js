import { register } from '../router.js';
import { getRangeReport } from '../../core/range.js';

export function createRangeCommand({ range = getRangeReport } = {}) {
  return {
    description: 'Measure a range drawn on the chart (rectangle or date and price range): tv range-report [ENTITY_ID] (default: the most recent one)',
    options: {},
    handler: (options, positionals = []) => {
      try {
        for (const name of Object.keys(options)) throw new Error('Unknown range-report option: --' + name);
        if (positionals.length > 1) throw new Error('Usage: tv range-report [ENTITY_ID]');
        return range({ entity_id: positionals[0] });
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('range-report', createRangeCommand());