import { register } from '../router.js';
import { compareSnapshots } from '../../core/snapshot_diff.js';
import { readSnapshot } from '../../core/snapshot_store.js';

register('snapshot-diff', {
  description: 'Compare two saved snapshot JSON files: tv snapshot-diff before.json after.json (offline)',
  handler: (options, positionals) => {
    try {
      if (Object.keys(options).length) throw new Error('snapshot-diff accepts no options. Use tv snapshot-diff --help.');
      if (positionals.length !== 2) throw new Error('Usage: tv snapshot-diff before.json after.json');
      return compareSnapshots({ before: readSnapshot(positionals[0]), after: readSnapshot(positionals[1]) });
    } catch (error) {
      error.exitCode = 1;
      throw error;
    }
  },
});
