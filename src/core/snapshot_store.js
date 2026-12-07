/** Explicit local-file persistence for snapshots; collection itself stays read-only. */
import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_BYTES = 10 * 1024 * 1024;

export function prepareSnapshotOutput(output) {
  if (typeof output !== 'string' || !output.trim()) throw new Error('--output requires a nonempty file path');
  const path = resolve(output);
  // lstat also detects dangling symlinks, which must never be replaced.
  try {
    lstatSync(path);
    throw new Error('Snapshot output already exists; choose a new file: ' + path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!statSync(dirname(path)).isDirectory()) throw new Error('Snapshot output parent must be a directory');
  return path;
}

export function readSnapshot(path) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error('Snapshot path must be a regular file: ' + path);
  if (stat.size > MAX_BYTES) throw new Error('Snapshot file exceeds the 10 MiB limit: ' + path);
  try {
    const bytes = readFileSync(path);
    if (bytes.length > MAX_BYTES) throw new Error('Snapshot file exceeds the 10 MiB limit');
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) { throw new Error('Could not read snapshot JSON from ' + path + ': ' + error.message, { cause: error }); }
}

export function saveSnapshot({ report, output, _deps } = {}) {
  if (report?.success !== true || report.schema_version !== 1 || typeof report.partial !== 'boolean'
    || typeof report.chart?.symbol !== 'string' || typeof report.captured_at !== 'string') {
    throw new Error('Only a successful schema-version-1 snapshot can be saved');
  }
  const path = prepareSnapshotOutput(output);
  const json = JSON.stringify(report, null, 2) + '\n';
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_BYTES) throw new Error('Snapshot output exceeds the 10 MiB limit');
  const temporary = join(dirname(path), '.tv-snapshot-' + randomUUID() + '.tmp');
  const publish = _deps?.linkSync || linkSync;
  const removeTemporary = _deps?.unlinkSync || unlinkSync;
  const result = { path, bytes };
  let descriptor;
  let created = false;
  let failure;
  try {
    descriptor = openSync(temporary, 'wx', 0o600);
    created = true;
    writeFileSync(descriptor, json, 'utf8');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    // Same-directory hard-link publication is atomic and refuses an existing
    // destination. No rename fallback: rename may overwrite a competing file.
    publish(temporary, path);
    return result;
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
    throw failure;
  } finally {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch { /* preserve the original write error */ }
    }
    if (created) {
      try { removeTemporary(temporary); }
      catch (error) {
        const warning = 'Could not remove temporary snapshot file ' + temporary + ': ' + error.message;
        if (failure) failure.message += '; ' + warning;
        else result.cleanup_warning = warning;
      }
    }
  }
}
