import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const cargoBin = '/home/MrAOS/.cargo/bin';
const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(root, 'target');
const env = {
  ...process.env,
  PATH: `${cargoBin}:${process.env.PATH ?? ''}`,
  CARGO_TARGET_DIR: targetDir,
  CARGO_INCREMENTAL: '0',
};

console.log(`Building Rust workspace (release) into ${targetDir}...`);
const res = spawnSync('cargo', ['build', '--workspace', '--release', '--offline'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

const ext = process.platform === 'win32' ? '.exe' : '';
const wrapBin = path.join(root, 'Wrap', 'bin');
fs.mkdirSync(wrapBin, { recursive: true });

for (const name of ['daily-check-backend', 'daily-check-plugin-worker']) {
  const src = path.join(targetDir, 'release', `${name}${ext}`);
  const dst = path.join(wrapBin, `${name}${ext}`);
  fs.copyFileSync(src, dst);
  if (process.platform !== 'win32') {
    fs.chmodSync(dst, 0o755);
  }
  console.log(`Copied ${src} -> ${dst}`);
}
