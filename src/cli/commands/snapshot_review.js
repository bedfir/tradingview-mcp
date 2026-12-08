import { statSync } from 'node:fs';
import { register } from '../router.js';
import { readSnapshot } from '../../core/snapshot_store.js';
import { reviewSnapshots, MAX_REVIEW_REPORTS, MAX_REVIEW_BYTES } from '../../core/snapshot_review.js';

export function createSnapshotReviewCommand({ review = reviewSnapshots, read = readSnapshot, stat = statSync } = {}) {
  return {
    description: 'Review 1 to 100 saved snapshots across symbols and timeframes (offline): tv snapshot-review first.json [more.json ...]',
    options: {},
    handler: (options, positionals = []) => {
      try {
        if (Object.keys(options).length) throw new Error('snapshot-review accepts no options. Use tv snapshot-review --help.');
        if (positionals.length < 1 || positionals.length > MAX_REVIEW_REPORTS) {
          throw new Error('Usage: tv snapshot-review first.json [more.json ...] (1 to ' + MAX_REVIEW_REPORTS + ' files)');
        }
        let bytes = 0;
        for (const file of positionals) {
          const info = stat(file);
          if (!info.isFile()) throw new Error('Snapshot path must be a regular file: ' + file);
          bytes += info.size;
          if (bytes > MAX_REVIEW_BYTES) throw new Error('Review files exceed the combined 10 MiB limit at: ' + file);
        }
        const reports = positionals.map(file => read(file));
        try { return review({ reports }); }
        catch (error) {
          if (Array.isArray(error.reportIndices)) {
            const files = error.reportIndices.filter(index => Number.isInteger(index) && index >= 0 && index < positionals.length)
              .map(index => 'reports[' + index + '] = ' + positionals[index]);
            if (files.length) error.message += ' (files: ' + files.join(', ') + ')';
          }
          throw error;
        }
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('snapshot-review', createSnapshotReviewCommand());
