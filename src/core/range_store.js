/** Explicit range-report archives. Pure local I/O; no chart or connection imports. */
import { prepareJsonOutput, readJsonFile, saveJsonExclusive } from './_json_store.js';

import { validateRangeReport, validateRangeArchive } from './_range_archive_schema.js';

export function prepareRangeOutput(output) {
  return prepareJsonOutput(output, 'Range archive');
}

export function saveRangeReport({ report, output, _deps } = {}) {
  validateRangeReport(report);
  const archive = {
    schema_version: 1, kind: 'range_report',
    archived_at: (_deps?.now || (() => new Date()))().toISOString(),
    report,
  };
  validateRangeArchive(archive);
  return { ...saveJsonExclusive({ value: archive, output, kind: 'Range archive', tag: 'range', _deps }),
    archived_at: archive.archived_at };
}

export function readRangeArchive(path) {
  return validateRangeArchive(readJsonFile(path, 'Range archive'));
}
