/**
 * Import and register MCP tools without starting the server or invoking handlers.
 * This catches tool-module startup failures that core-only unit tests miss.
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { z } from 'zod';

const toolsUrl = new URL('../src/tools/', import.meta.url);
const moduleFiles = readdirSync(toolsUrl).filter((file) => file.endsWith('.js')).sort();
const registry = [];
const groups = [];

describe('MCP tool registry (offline)', () => {
  before(async () => {
    const registeredFunctions = new Set();
    for (const file of moduleFiles) {
      let module;
      try {
        module = await import(new URL(file, toolsUrl).href);
      } catch (cause) {
        throw new Error('Failed to import src/tools/' + file, { cause });
      }
      const registrations = Object.entries(module).filter(([name]) => /^register.*Tools$/.test(name));
      if (file.startsWith('_')) continue;
      assert.ok(registrations.length > 0, file + ' must export a registration function');
      for (const [exportName, register] of registrations) {
        assert.equal(typeof register, 'function', file + ': ' + exportName);
        if (registeredFunctions.has(register)) continue;
        registeredFunctions.add(register);
        const start = registry.length;
        register({
          tool(name, description, schema, handler) {
            registry.push({ file, name, description, schema, handler });
          },
        });
        groups.push({ file, exportName, count: registry.length - start });
      }
    }
  });

  it('imports all modules and registers tools from every group', () => {
    assert.ok(moduleFiles.length > 0);
    assert.ok(groups.length > 0);
    for (const group of groups) {
      assert.ok(group.count > 0, group.file + ': ' + group.exportName + ' registered no tools');
    }
  });

  it('uses unique snake_case tool names across all groups', () => {
    const names = new Set();
    for (const { file, name } of registry) {
      assert.equal(typeof name, 'string', file + ': tool name');
      assert.match(name, /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/, file + ': ' + name);
      assert.ok(!names.has(name), 'Duplicate tool name: ' + name + ' in ' + file);
      names.add(name);
    }
  });

  it('provides a nonempty description and a handler for every tool', () => {
    for (const { name, description, handler } of registry) {
      assert.equal(typeof description, 'string', name + ': description');
      assert.ok(description.trim().length > 0, name + ': empty description');
      assert.equal(typeof handler, 'function', name + ': handler');
    }
  });

  it('provides plain schema objects containing Zod types', () => {
    for (const { name, schema } of registry) {
      assert.ok(schema && typeof schema === 'object', name + ': schema');
      assert.equal(Object.getPrototypeOf(schema), Object.prototype, name + ': plain schema object');
      for (const [parameter, type] of Object.entries(schema)) {
        assert.ok(type instanceof z.ZodType, name + ': ' + parameter + ' must be a Zod type');
      }
    }
  });

  it('registers the tool entries listed in AGENTS.md', () => {
    const documentation = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
    // Tool lists and table rows start with a tool name; prose also names parameters.
    const references = [...documentation.matchAll(/^\s*(?:[-*]|\d+\.|\|)\s+\x60([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\x60/gm)]
      .map((match) => match[1]);
    assert.ok(references.length > 0, 'No documented tool references found');
    const names = new Set(registry.map(({ name }) => name));
    for (const name of new Set(references)) {
      assert.ok(names.has(name), 'Documented tool is not registered: ' + name);
    }
  });

  it('keeps agent instructions in AGENTS.md and CLAUDE.md as a pure import', () => {
    const agents = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
    const claude = readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8');
    assert.match(agents, /any AI agent or MCP client/);
    assert.match(claude, /^@AGENTS\.md$/m);
    assert.ok(claude.length < 400, 'CLAUDE.md must not duplicate the instructions');
  });
});
