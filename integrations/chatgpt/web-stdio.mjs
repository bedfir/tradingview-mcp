// Private tunnel stdio target. This file never opens a network listener.
// Shared startup for the standard launcher and the explicit read-only entry.
import { pathToFileURL } from 'node:url';
const fail = () => {
  process.stderr.write('MCP startup refused; verify the profile prerequisite and loopback CDP configuration.\n');
  process.exitCode = 1;
};

export async function startStdio(profile) {
  try {
    if (!['read', 'write'].includes(profile)) throw new Error('profile');
    const host = process.env.TV_CDP_HOST || process.env.CDP_HOST || '127.0.0.1';
    const port = process.env.TV_CDP_PORT || process.env.CDP_PORT || '9222';
    if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('host');
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('port');

    // The tunnel credential belongs to the tunnel process, never to MCP tools.
    // Keep only OS runtime variables; do not inherit API keys, debug flags,
    // Node preload options, tunnel configuration or arbitrary application env.
    const keep = new Set(['path', 'pathext', 'systemroot', 'windir', 'comspec',
      'temp', 'tmp', 'tmpdir', 'home', 'userprofile', 'appdata', 'localappdata',
      'lang', 'lc_all', 'tz']);
    for (const key of Object.keys(process.env)) {
      if (!keep.has(key.toLowerCase())) delete process.env[key];
    }
    process.env.TV_CDP_HOST = host;
    process.env.TV_CDP_PORT = port;
    process.env.TV_MCP_PROFILE = profile;

    const profiles = await import('../../src/tool_profiles.js');
    if (profiles.resolveToolProfile() !== profile ||
        !Array.isArray(profiles.READ_TOOL_NAMES) || !profiles.READ_TOOL_NAMES.length ||
        typeof profiles.createProfiledRegistrar !== 'function') throw new Error('profile');
    await import('../../src/server.js');
  } catch {
    // Never echo raw errors: inherited values or tool payloads may be sensitive.
    fail();
  }
}

// Retained as an explicitly read-only entry point for existing installations.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) fail();
  else await startStdio('read');
}
