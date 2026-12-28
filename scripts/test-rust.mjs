import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const cargoBin = '/home/MrAOS/.cargo/bin';
const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(root, 'target');
const ext = process.platform === 'win32' ? '.exe' : '';
const env = {
  ...process.env,
  PATH: `${cargoBin}:${process.env.PATH ?? ''}`,
  CARGO_TARGET_DIR: targetDir,
  CARGO_INCREMENTAL: '0',
  DAILY_CHECK_PLUGIN_WORKER_BIN: path.join(targetDir, 'debug', `daily-check-plugin-worker${ext}`),
};

// Ensure plugin worker binary exists in debug target before integration tests run
const buildWorker = spawnSync(
  'cargo',
  ['build', '-p', 'daily-check-plugins', '--bin', 'daily-check-plugin-worker', '--offline'],
  { cwd: root, env, stdio: 'inherit' },
);
if (buildWorker.status !== 0) {
  process.exit(buildWorker.status ?? 1);
}

const res = spawnSync('cargo', ['test', '--workspace', '--offline'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
