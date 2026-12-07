import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { readSnapshot, saveSnapshot, prepareSnapshotOutput } from '../src/core/snapshot_store.js';
import { snapshot } from '../src/core/index.js';
import { createSnapshotCommand } from '../src/cli/commands/snapshot.js';

const report = () => ({ success: true, partial: false, schema_version: 1, captured_at: '2026-12-07T12:00:00.000Z', chart: { symbol: 'AAPL', resolution: '60', studies: [] } });
function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'tv-snapshot-store-'));
  t.after(() => {
    assert.equal(dirname(resolve(path)), resolve(tmpdir()));
    rmSync(path, { recursive: true, force: true });
  });
  return path;
}

describe('snapshot persistence', () => {
  it('exports explicit read/save APIs through the public snapshot namespace', () => {
    assert.equal(snapshot.readSnapshot, readSnapshot);
    assert.equal(snapshot.saveSnapshot, saveSnapshot);
  });

  it('publishes complete UTF-8 JSON with no temporary file left behind', (t) => {
    const path = folder(t);
    const output = join(path, 'capture\'s copy.json');
    const original = report();
    const saved = saveSnapshot({ report: original, output });
    assert.equal(saved.path, output);
    const bytes = readFileSync(output);
    assert.equal(saved.bytes, bytes.length);
    assert.equal(bytes.toString('utf8').endsWith('\n'), true);
    assert.deepEqual(readSnapshot(output), original);
    assert.deepEqual(readdirSync(path), ['capture\'s copy.json']);
    assert.equal('saved_to' in original, false);
  });

  it('never overwrites an existing destination', (t) => {
    const path = folder(t);
    const output = join(path, 'existing.json');
    writeFileSync(output, 'keep this');
    assert.throws(() => saveSnapshot({ report: report(), output }), /already exists/);
    assert.equal(readFileSync(output, 'utf8'), 'keep this');
    assert.deepEqual(readdirSync(path), ['existing.json']);
  });

  it('rejects invalid paths, existing directories, invalid reports and oversized data without files', (t) => {
    const path = folder(t);
    for (const output of ['', true, null]) assert.throws(() => prepareSnapshotOutput(output), /nonempty file path/);
    assert.throws(() => prepareSnapshotOutput(path), /already exists/);
    assert.throws(() => prepareSnapshotOutput(join(path, 'missing', 'capture.json')), /ENOENT/);
    assert.throws(() => saveSnapshot({ report: { success: false }, output: join(path, 'bad.json') }), /successful/);
    assert.throws(() => saveSnapshot({ report: { ...report(), extra: 'x'.repeat(10 * 1024 * 1024) }, output: join(path, 'big.json') }), /10 MiB/);
    assert.deepEqual(readdirSync(path), []);
  });

  it('cleans up an unpublished file if atomic publication is unsupported', (t) => {
    const path = folder(t);
    const output = join(path, 'capture.json');
    assert.throws(() => saveSnapshot({ report: report(), output, _deps: { linkSync: () => { throw new Error('Links unsupported'); } } }), /Links unsupported/);
    assert.equal(existsSync(output), false);
    assert.deepEqual(readdirSync(path), []);
  });

  it('preserves a competing output created after preflight', (t) => {
    const path = folder(t);
    const output = join(path, 'capture.json');
    assert.throws(() => saveSnapshot({ report: report(), output, _deps: { linkSync: () => {
      writeFileSync(output, 'competing file', { flag: 'wx' });
      throw Object.assign(new Error('Destination exists'), { code: 'EEXIST' });
    } } }), /Destination exists/);
    assert.equal(readFileSync(output, 'utf8'), 'competing file');
    assert.deepEqual(readdirSync(path), ['capture.json']);
  });

  it('reports cleanup trouble separately after a successful save', (t) => {
    const path = folder(t);
    const output = join(path, 'capture.json');
    const saved = saveSnapshot({ report: report(), output, _deps: { unlinkSync: () => { throw new Error('Cleanup denied'); } } });
    assert.deepEqual(readSnapshot(output), report());
    assert.match(saved.cleanup_warning, /Cleanup denied/);
    assert.equal(readdirSync(path).filter((file) => file.endsWith('.tmp')).length, 1);
  });

  it('retains the original publication error code and reports an unremoved temporary file', (t) => {
    const path = folder(t);
    const output = join(path, 'capture.json');
    assert.throws(() => saveSnapshot({ report: report(), output, _deps: {
      linkSync: () => { throw Object.assign(new Error('Publication denied'), { code: 'EACCES' }); },
      unlinkSync: () => { throw new Error('Cleanup denied'); },
    } }), (error) => error.code === 'EACCES' && /Publication denied/.test(error.message)
      && /Could not remove temporary snapshot file/.test(error.message) && /\.tmp/.test(error.message));
    assert.equal(existsSync(output), false);
    assert.equal(readdirSync(path).length, 1);
  });

  it('saves through the actual CLI handler and rejects existing output before collection', async (t) => {
    const path = folder(t);
    const output = join(path, 'capture.json');
    let invocations = 0;
    const command = createSnapshotCommand({ snapshot: async () => { invocations++; return report(); } });
    const result = await command.handler({ output }, []);
    assert.equal(result.saved_to, output);
    assert.deepEqual(readSnapshot(output), report());
    assert.equal(invocations, 1);
    assert.throws(() => command.handler({ output }, []), /already exists/);
    assert.equal(invocations, 1);
    assert.throws(() => command.handler({ output: true }, []), /nonempty file path/);
    assert.equal(invocations, 1);
  });

  it('does not save or leave files when collection fails', async (t) => {
    const path = folder(t);
    const command = createSnapshotCommand({ snapshot: async () => { throw new Error('CDP connection failed'); } });
    await assert.rejects(() => command.handler({ output: join(path, 'capture.json') }, []), /CDP connection failed/);
    assert.deepEqual(readdirSync(path), []);
  });
});
