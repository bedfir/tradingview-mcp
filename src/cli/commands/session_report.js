import { statSync } from 'node:fs';
import { basename } from 'node:path';
import { register } from '../router.js';
import { readSnapshot } from '../../core/snapshot_store.js';
import { buildSessionReport, prepareSessionOutput, saveSessionReport, MAX_SESSION_INPUTS, MAX_SESSION_BYTES } from '../../core/session_report.js';

export function createSessionReportCommand({ build = buildSessionReport, read = readSnapshot, save = saveSessionReport, stat = statSync } = {}) {
  return {
    description: 'Write an offline Markdown session report from saved snapshots and range archives: tv session-report --output FILE.md first.json [more.json ...]',
    options: {
      output: { type: 'string', short: 'o', description: 'New Markdown file to write; never overwrites' },
      title: { type: 'string', description: 'Report title (default: Trading session report)' },
      'generated-at': { type: 'string', description: 'Optional UTC ISO timestamp printed in the report (keeps output reproducible)' },
    },
    handler: (options, positionals = []) => {
      try {
        for (const name of Object.keys(options)) {
          if (!['output', 'title', 'generated-at'].includes(name)) throw new Error('Unknown session-report option: --' + name);
        }
        for (const name of ['output', 'title', 'generated-at']) {
          if (options[name] !== undefined && (typeof options[name] !== 'string' || !options[name].trim() || options[name].startsWith('-'))) {
            throw new Error('--' + name + ' requires a nonempty value, not another option');
          }
        }
        if (options.output === undefined || positionals.length < 1 || positionals.length > MAX_SESSION_INPUTS) {
          throw new Error('Usage: tv session-report --output FILE.md first.json [more.json ...] (1 to ' + MAX_SESSION_INPUTS + ' files)');
        }
        const output = prepareSessionOutput(options.output);
        let bytes = 0;
        for (const file of positionals) {
          const info = stat(file);
          if (!info.isFile()) throw new Error('Input path must be a regular file: ' + file);
          bytes += info.size;
          if (bytes > MAX_SESSION_BYTES) throw new Error('Session files exceed the combined 10 MiB limit at: ' + file);
        }
        const inputs = positionals.map(file => {
          try { return { name: basename(file), value: read(file) }; }
          catch (error) { throw new Error(file + ': ' + error.message, { cause: error }); }
        });
        const report = build({ inputs, ...(options.title !== undefined ? { title: options.title } : {}),
          ...(options['generated-at'] !== undefined ? { generated_at: options['generated-at'] } : {}) });
        const saved = save({ markdown: report.markdown, output });
        const { markdown, ...summary } = report;
        return { ...summary, saved_to: saved.path, bytes: saved.bytes,
          ...(saved.cleanup_warning ? { save_warning: saved.cleanup_warning } : {}) };
      } catch (error) { error.exitCode = 1; throw error; }
    },
  };
}

register('session-report', createSessionReportCommand());
