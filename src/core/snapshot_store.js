/** Explicit local-file persistence for snapshots; collection itself stays read-only. */
import { prepareJsonOutput, readJsonFile, saveJsonExclusive } from './_json_store.js';

export function prepareSnapshotOutput(output) {
  return prepareJsonOutput(output, 'Snapshot');
}

export function readSnapshot(path) {
  return readJsonFile(path, 'Snapshot');
}

export function saveSnapshot({ report, output, _deps } = {}) {
  if (report?.success !== true || report.schema_version !== 1 || typeof report.partial !== 'boolean'
    || typeof report.chart?.symbol !== 'string' || typeof report.captured_at !== 'string') {
    throw new Error('Only a successful schema-version-1 snapshot can be saved');
  }
  return saveJsonExclusive({ value: report, output, kind: 'Snapshot', tag: 'snapshot', _deps });
}
