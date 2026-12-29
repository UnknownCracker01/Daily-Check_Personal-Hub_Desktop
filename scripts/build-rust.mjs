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
const buildTarget = (process.env.CARGO_BUILD_TARGET ?? '').trim();
const cargoModeFlag = process.env.DAILY_CHECK_CARGO_ONLINE === '1' ? '--locked' : '--offline';

const env = {
  ...process.env,
  PATH: pathParts.join(path.delimiter),
  CARGO_TARGET_DIR: targetDir,
  CARGO_INCREMENTAL: '0',
};

const cargoArgs = ['build', '--workspace', '--release', cargoModeFlag];
if (buildTarget) {
  cargoArgs.push('--target', buildTarget);
}

console.log(
  `Building Rust workspace (release${buildTarget ? `, target=${buildTarget}` : ''}) into ${targetDir}...`,
);
const res = spawnSync('cargo', cargoArgs, {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

const isWin = process.platform === 'win32' || buildTarget.includes('windows');
const ext = isWin ? '.exe' : '';
const releaseDir = buildTarget
  ? path.join(targetDir, buildTarget, 'release')
  : path.join(targetDir, 'release');
const wrapBin = path.join(root, 'Wrap', 'bin');
fs.mkdirSync(wrapBin, { recursive: true });

function atomicCopyExecutable(src, dst, executable) {
  const tmp = `${dst}.tmp-${process.pid}`;
  fs.copyFileSync(src, tmp);
  if (executable && process.platform !== 'win32') {
    fs.chmodSync(tmp, 0o755);
  }
  fs.renameSync(tmp, dst);
}

for (const name of ['daily-check-backend', 'daily-check-plugin-worker']) {
  const src = path.join(releaseDir, `${name}${ext}`);
  const dst = path.join(wrapBin, `${name}${ext}`);
  atomicCopyExecutable(src, dst, true);
  console.log(`Copied ${src} -> ${dst}`);
}

// On Windows, bundle libcrypto*.dll alongside the Rust binaries if OPENSSL_DIR provides a DLL,
// ensuring clean Windows machines without system OpenSSL can launch daily-check-backend.exe.
if (isWin && process.env.OPENSSL_DIR) {
  for (const candidateDir of [path.join(process.env.OPENSSL_DIR, 'bin'), process.env.OPENSSL_DIR]) {
    if (!fs.existsSync(candidateDir)) continue;
    for (const entry of fs.readdirSync(candidateDir)) {
      if (/^libcrypto.*\.dll$/i.test(entry)) {
        const srcDll = path.join(candidateDir, entry);
        const dstDll = path.join(wrapBin, entry);
        atomicCopyExecutable(srcDll, dstDll, false);
        console.log(`Bundled Windows OpenSSL runtime ${srcDll} -> ${dstDll}`);
      }
    }
  }
}
