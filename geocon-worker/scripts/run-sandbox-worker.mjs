import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sentinel = process.argv.includes('--sentinel');
const secret = sentinel ? 'GEOCON_SENTINEL_DO_NOT_USE' : (() => {
  const result = spawnSync('security', ['find-generic-password', '-a', 'williamzakrajshek', '-s', 'cdawgs-geocon-square-sandbox-token', '-w'], { encoding: 'utf8' });
  if (result.status !== 0 || !result.stdout.trim()) throw new Error('sandbox_keychain_read_failed');
  return result.stdout.trim();
})();
const child = spawn(join(root, 'node_modules/.bin/wrangler'), ['dev', '--local', '--ip', '127.0.0.1', '--port', sentinel ? '8790' : '8791', '--var', 'PUBLIC_ORIGIN:http://127.0.0.1:4173', '--var', 'SQUARE_API_VERSION:2026-11-18', '--var', 'SQUARE_LOCATION_ID:L7QJAF8500PG4', '--persist-to', join(root, '.wrangler-sandbox-state'), '--show-interactive-dev-session=false'], {
  cwd: root,
  env: { PATH: process.env.PATH, SQUARE_ACCESS_TOKEN: secret },
  stdio: 'inherit'
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 1));
