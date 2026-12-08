/** Internal bounded JSON persistence shared by explicit local exports. */
import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const MAX_JSON_BYTES = 10 * 1024 * 1024;

export function prepareJsonOutput(output, kind) {
  if (typeof output !== 'string' || !output.trim()) throw new Error('--output requires a nonempty file path');
  const path = resolve(output);
  try {
    lstatSync(path); // Includes dangling symlinks: they must never be replaced.
    throw new Error(kind + ' output already exists; choose a new file: ' + path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!statSync(dirname(path)).isDirectory()) throw new Error(kind + ' output parent must be a directory');
  return path;
}

export function readJsonFile(path, kind) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(kind + ' path must be a regular file: ' + path);
  if (stat.size > MAX_JSON_BYTES) throw new Error(kind + ' file exceeds the 10 MiB limit: ' + path);
  try {
    const bytes = readFileSync(path);
    if (bytes.length > MAX_JSON_BYTES) throw new Error(kind + ' file exceeds the 10 MiB limit');
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) { throw new Error('Could not read ' + kind.toLowerCase() + ' JSON from ' + path + ': ' + error.message, { cause: error }); }
}

export function saveJsonExclusive({ value, text, output, kind, tag, _deps }) {
  const path = prepareJsonOutput(output, kind);
  // `text` publishes preformatted UTF-8 text (for example Markdown) with the same no-overwrite guarantees.
  const json = text !== undefined ? text : JSON.stringify(value, null, 2) + '\n';
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_JSON_BYTES) throw new Error(kind + ' output exceeds the 10 MiB limit');
  const temporary = join(dirname(path), '.tv-' + tag + '-' + randomUUID() + '.tmp');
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
    // Atomic no-overwrite publication; no rename fallback that could replace a file.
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
        const warning = 'Could not remove temporary ' + kind.toLowerCase() + ' file ' + temporary + ': ' + error.message;
        if (failure) failure.message += '; ' + warning;
        else result.cleanup_warning = warning;
      }
    }
  }
}
