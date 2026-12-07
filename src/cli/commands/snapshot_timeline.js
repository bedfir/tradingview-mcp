import { register } from '../router.js';
import { readSnapshot } from '../../core/snapshot_store.js';
import { summarizeSnapshots } from '../../core/snapshot_timeline.js';

register('snapshot-timeline', {
  description: 'Summarize 2 to 100 saved snapshot files chronologically (offline)',
  options: { 'max-series': { type: 'string', short: 'm', description: 'Indicator-field series limit (default 100, from 1 to 500)' } },
  handler: (options, positionals) => {
    try {
      if (Object.keys(options).some((key) => key !== 'max-series')) throw new Error('Unknown snapshot-timeline option');
      const value = options['max-series'];
      if (value !== undefined && (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 500)) {
        throw new Error('--max-series requires a decimal integer between 1 and 500');
      }
      if (positionals.length < 2 || positionals.length > 100) throw new Error('Usage: tv snapshot-timeline first.json second.json [more.json ...]');
      return summarizeSnapshots({ reports: positionals.map(readSnapshot), max_series: value === undefined ? 100 : Number(value) });
    } catch (error) { error.exitCode = 1; throw error; }
  },
});
