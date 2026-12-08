import { register } from '../router.js';
import { alertsFromLevels } from '../../core/alert_levels.js';

export function createAlertLevelsCommand({ run = alertsFromLevels } = {}) {
  return {
    description: 'Create price alerts from Pine indicator levels (dry run unless --apply): tv alert-levels [--study NAME] [--max N] [--within PCT] [--apply]',
    options: {
      study: { type: 'string', description: 'Only indicators whose name contains this text' },
      max: { type: 'string', description: 'Maximum number of alerts (1-20, default 6)' },
      within: { type: 'string', description: 'Only levels within this percent of the last price' },
      apply: { type: 'boolean', description: 'Create the alerts (default: dry run)' },
    },
    handler: (options, positionals = []) => {
      try {
        if (positionals.length > 0) throw new Error('Usage: tv alert-levels [--study NAME] [--max N] [--within PCT] [--apply]');
        const number = (value, name) => {
          if (value === undefined) return undefined;
          const parsed = Number(value);
          if (value === '' || !Number.isFinite(parsed)) throw new Error('--' + name + ' must be a number');
          return parsed;
        };
        return run({ study_filter: options.study, max_alerts: number(options.max, 'max'), within_pct: number(options.within, 'within'), apply: options.apply === true });
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('alert-levels', createAlertLevelsCommand());
