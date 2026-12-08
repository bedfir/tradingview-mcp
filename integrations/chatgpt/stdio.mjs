// Standard client/tunnel target: all tools, no profile environment setup needed.
import { startStdio } from './web-stdio.mjs';

const flags = process.argv.slice(2);
if (flags.length > 1 || flags.some(flag => flag !== '--read-only')) {
  process.stderr.write('Usage: node integrations/chatgpt/stdio.mjs [--read-only]\n');
  process.exitCode = 1;
} else {
  await startStdio(flags.includes('--read-only') ? 'read' : 'write');
}
