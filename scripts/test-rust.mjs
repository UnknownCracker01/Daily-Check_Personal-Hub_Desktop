import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const localCargoBin = '/home/MrAOS/.cargo/bin';
const pathParts = [process.env.PATH ?? ''].filter(Boolean);
if (fs.existsSync(localCargoBin)) {
  pathParts.unshift(localCargoBin);
}

const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(root, 'target');
const ext = process.platform === 'win32' ? '.exe' : '';
const cargoModeFlag = process.env.DAILY_CHECK_CARGO_ONLINE === '1' ? '--locked' : '--offline';

if (process.platform === 'win32' && process.env.OPENSSL_DIR) {
  const opensslBin = path.join(process.env.OPENSSL_DIR, 'bin');
  if (fs.existsSync(opensslBin)) {
    pathParts.unshift(opensslBin);
  }
}

const env = {
  ...process.env,
  PATH: pathParts.join(path.delimiter),
  CARGO_TARGET_DIR: targetDir,
  CARGO_INCREMENTAL: '0',
  DAILY_CHECK_PLUGIN_WORKER_BIN: path.join(targetDir, 'debug', `daily-check-plugin-worker${ext}`),
};

// Ensure plugin worker binary exists in debug target before integration tests run
const buildWorker = spawnSync(
  'cargo',
  ['build', '-p', 'daily-check-plugins', '--bin', 'daily-check-plugin-worker', cargoModeFlag],
  { cwd: root, env, stdio: 'inherit' },
);
if (buildWorker.status !== 0) {
  process.exit(buildWorker.status ?? 1);
}

const res = spawnSync('cargo', ['test', '--workspace', cargoModeFlag], {
  cwd: root,
  env,
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
