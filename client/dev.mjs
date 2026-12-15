import { spawn } from 'node:child_process';
import { build } from 'vite';

// Only the Node workshop server serves files, including during local development.
// Keep previous hashed bundles until the next clean build so an open tab can finish loading.
const watcher = await build({ build: { watch: {}, emptyOutDir: false } });
let server;
let stopping = false;

async function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  server?.kill('SIGTERM');
  await watcher.close();
}

watcher.on('event', event => {
  if (event.code !== 'BUNDLE_END' || server || stopping) return;
  server = spawn(process.execPath, ['--watch', 'server/start.ts'], { stdio: 'inherit' });
  server.once('exit', code => { void stop(code ?? 0); });
  server.once('error', error => { console.error(error.message); void stop(1); });
});

process.once('SIGINT', () => { void stop(0); });
process.once('SIGTERM', () => { void stop(0); });
