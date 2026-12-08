import { statSync } from 'node:fs';
import { register } from '../router.js';
import { readRangeArchive } from '../../core/range_store.js';
import { compareRangeArchives, MAX_RANGE_COMPARE_BYTES } from '../../core/range_compare.js';

export function createRangeCompareCommand({ read = readRangeArchive, stat = statSync, compare = compareRangeArchives } = {}) {
  return {
    description: 'Compare two saved range-report archives offline: tv range-compare BEFORE.json AFTER.json',
    options: {},
    handler: (options, positionals = []) => {
      try {
        if (Object.keys(options).length) throw new Error('range-compare accepts no options. Use tv range-compare --help.');
        if (positionals.length !== 2) throw new Error('Usage: tv range-compare BEFORE.json AFTER.json');
        let bytes = 0;
        for (const file of positionals) {
          const info = stat(file);
          if (!info.isFile()) throw new Error('Range archive path must be a regular file: ' + file);
          bytes += info.size;
          if (bytes > MAX_RANGE_COMPARE_BYTES) throw new Error('Range comparison files exceed the combined 10 MiB limit at: ' + file);
        }
        const archives = positionals.map((file, index) => {
          try { return read(file); }
          catch (error) { throw new Error((index ? 'after' : 'before') + ' archive ' + file + ': ' + error.message, { cause: error }); }
        });
        try { return compare({ before: archives[0], after: archives[1] }); }
        catch (error) {
          error.message += ' (before: ' + positionals[0] + '; after: ' + positionals[1] + ')';
          throw error;
        }
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('range-compare', createRangeCompareCommand());
