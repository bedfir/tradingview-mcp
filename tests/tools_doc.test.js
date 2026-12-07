import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { collectTools, renderToolsDoc } from '../scripts/generate-tools-doc.mjs';

describe('Generated MCP tool catalogue (offline)', () => {
  it('docs/TOOLS.md matches every current registration and parameter schema', async () => {
    const expected = renderToolsDoc(await collectTools());
    const current = await readFile(new URL('../docs/TOOLS.md', import.meta.url), 'utf8');
    assert.equal(current.replace(/\r\n/g, '\n'), expected,
      'Regenerate stale documentation: node scripts/generate-tools-doc.mjs');
  });

  it('distinguishes required parameters, strict booleans and coercing numbers', async () => {
    const tools = await collectTools();
    const visibility = tools.find(tool => tool.name === 'indicator_toggle_visibility');
    assert.ok(visibility.jsonSchema.required.includes('visible'));
    assert.ok(!visibility.coerced.includes('visible'), 'booleans use strict boolish parsing');
    assert.match(renderToolsDoc([visibility]), /\| visible \| boolean \| Yes \| No \|/);
    const tab = tools.find(tool => tool.name === 'tab_switch');
    assert.ok(tab.coerced.includes('index'));
    assert.match(renderToolsDoc([tab]), /\| index \| integer \| Yes \| Yes \| minimum: 0;/);
    const snapshot = tools.find(tool => tool.name === 'chart_snapshot');
    const doc = renderToolsDoc([snapshot]);
    assert.match(doc, /\| count \| integer \| No \| No \| minimum: 1; maximum: 500 \|/);
  });

  it('renders literal descriptions, enums, nested objects and array bounds', () => {
    const jsonSchema = z.toJSONSchema(z.object({
      mode: z.enum(['one', 'two']).describe('a|b\n<script> \x60code\x60 *literal*'),
      points: z.array(z.object({ price: z.number(), label: z.string().optional() })).min(2).max(5),
      note: z.string().min(1).max(20).optional(),
    }), { io: 'output' });
    const doc = renderToolsDoc([{ module: 'example.js', name: 'example_tool',
      description: 'Literal [text] & <tag>', jsonSchema, coerced: [] }]);
    assert.ok(doc.includes('Literal &#91;text&#93; &amp; &lt;tag&gt;'));
    assert.ok(doc.includes('"one" &#124; "two"'));
    assert.ok(doc.includes('a&#124;b<br>&lt;script&gt; &#96;code&#96; &#42;literal&#42;'));
    assert.ok(doc.includes('Array&lt;{ price: number; label?: string }&gt;'));
    assert.ok(doc.includes('min items: 2; max items: 5'));
    assert.ok(doc.includes('| note | string | No | No | min length: 1; max length: 20 |'));
  });

  it('collects actual calls once without invoking handlers and rejects duplicate names', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tv-tools-doc-test-'));
    const moduleUrl = pathToFileURL(directory + '/');
    try {
      await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
      await writeFile(join(directory, 'example.js'), [
        'export function registerExampleTools(server) {',
        '  server.tool("example_tool", "Test description", {}, () => { throw Error("Handler must not run"); });',
        '}',
        'export { registerExampleTools as registerAliasTools };',
      ].join('\n'));
      const tools = await collectTools(moduleUrl);
      assert.equal(tools.length, 1);
      assert.equal(tools[0].name, 'example_tool');
      assert.ok(renderToolsDoc(tools).includes('No parameters.'));
      await writeFile(join(directory, 'duplicate.js'), [
        'export function registerDuplicateTools(server) {',
        '  server.tool("example_tool", "Duplicate", {}, () => {});',
        '}',
      ].join('\n'));
      await assert.rejects(collectTools(moduleUrl), /duplicate tool name/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
