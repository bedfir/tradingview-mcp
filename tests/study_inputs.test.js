import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compactStudyInputs } from '../src/core/data.js';

describe('compactStudyInputs', () => {
  const blob = 'A'.repeat(60000);
  const inputs = { text: blob, pineId: 'PUB;abc', in_0: { v: 21, f: true, t: 'integer' }, in_9: { v: blob, f: true, t: 'text' } };

  it('replaces long encoded strings with an omitted marker and keeps small inputs', () => {
    const out = compactStudyInputs(inputs);
    assert.deepEqual(out.text, { omitted: true, reason: 'opaque_or_long_string', length: 60000 });
    assert.deepEqual(out.in_9.v, { omitted: true, reason: 'opaque_or_long_string', length: 60000 });
    assert.equal(out.in_9.t, 'text');
    assert.equal(out.pineId, 'PUB;abc');
    assert.deepEqual(out.in_0, { v: 21, f: true, t: 'integer' });
    assert.ok(JSON.stringify(out).length < 1000);
  });

  it('keeps everything with verbose and tolerates null inputs', () => {
    assert.equal(compactStudyInputs(inputs, { verbose: true }), inputs);
    assert.equal(compactStudyInputs(null), null);
  });
});
