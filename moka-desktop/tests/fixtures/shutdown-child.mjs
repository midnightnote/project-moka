// Real-process harness for createShutdown. Holds NO ref'd handle of its own.
import { createShutdown } from '../../mcp/moka-mcp-stdio.mjs';
const mode = process.argv[2];
const never = () => new Promise(() => {});
const shutdown = createShutdown({
  server: { close: mode === 'never-close' ? never : async () => {} },
  disconnect: mode === 'never-disconnect' ? never : async () => false,
  stdin: { pause() {}, destroy() {} },
  fallbackMs: 800,
});
if (mode === 'nonzero') process.exitCode = 7;
shutdown(); shutdown();
