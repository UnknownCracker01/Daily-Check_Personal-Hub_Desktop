import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CHECKSUM_FILENAME = 'SHA256SUMS.txt';
const IGNORED_METADATA_RE = /^(SHA256SUMS\.txt|builder-debug\.yml|builder-effective-config\.ya?ml|latest(?:-[a-z0-9]+)?\.yml)$/i;

function parseArgs(argv) {
  let verify = false;
  let targetDir = '';
  for (const arg of argv) {
    if (arg === '--verify' || arg === '-c') {
      verify = true;
    } else if (!arg.startsWith('-')) {
      targetDir = arg;
    }
  }
  const resolvedDir = path.resolve(process.cwd(), targetDir || 'Wrap/release');
  return { verify, dir: resolvedDir };
}

function shouldIncludeFile(relPosix) {
  const base = path.posix.basename(relPosix);
  if (base.startsWith('.')) return false;
  if (IGNORED_METADATA_RE.test(base)) return false;
  if (base.endsWith('.blockmap')) return false;
  return true;
}

function collectReleaseFiles(baseDir, currentDir = baseDir) {
  if (!fs.existsSync(currentDir)) {
    return [];
  }
  const results = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing symlink inside release artifacts directory: ${full}`);
    }
    if (entry.isDirectory()) {
      results.push(...collectReleaseFiles(baseDir, full));
    } else if (entry.isFile()) {
      const relPosix = path.relative(baseDir, full).split(path.sep).join('/');
      if (shouldIncludeFile(relPosix)) {
        results.push({ full, relPosix });
      }
    }
  }
  results.sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));
  return results;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function generateChecksums(dir) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Artifacts directory does not exist: ${dir}`);
  }
  const files = collectReleaseFiles(dir);
  if (files.length === 0) {
    throw new Error(`No release artifacts found in ${dir}`);
  }

  const lines = [];
  for (const file of files) {
    const digest = await sha256File(file.full);
    lines.push(`${digest}  ${file.relPosix}`);
  }

  const outPath = path.join(dir, CHECKSUM_FILENAME);
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, { encoding: 'utf8' });
  console.log(`Generated ${outPath} (${lines.length} artifact(s)):`);
  for (const line of lines) {
    console.log(`  ${line}`);
  }
}

async function verifyChecksums(dir) {
  const sumPath = path.join(dir, CHECKSUM_FILENAME);
  if (!fs.existsSync(sumPath)) {
    throw new Error(`Missing checksum manifest: ${sumPath}`);
  }
  const raw = fs.readFileSync(sumPath, 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error(`${CHECKSUM_FILENAME} is empty.`);
  }

  const recorded = new Map();
  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64})  (.+)$/);
    if (!match) {
      throw new Error(`Malformed line in ${CHECKSUM_FILENAME}: "${line}"`);
    }
    const [, expectedHash, relPosix] = match;
    if (relPosix.includes('\0') || relPosix.split('/').includes('..') || path.isAbsolute(relPosix)) {
      throw new Error(`Unsafe artifact path in ${CHECKSUM_FILENAME}: "${relPosix}"`);
    }
    if (recorded.has(relPosix)) {
      throw new Error(`Duplicate artifact entry in ${CHECKSUM_FILENAME}: "${relPosix}"`);
    }
    recorded.set(relPosix, expectedHash);
  }

  const errors = [];
  for (const [relPosix, expectedHash] of recorded.entries()) {
    const full = path.resolve(dir, ...relPosix.split('/'));
    if (!full.startsWith(dir + path.sep)) {
      errors.push(`Path escapes artifacts directory: ${relPosix}`);
      continue;
    }
    if (!fs.existsSync(full)) {
      errors.push(`Missing file listed in ${CHECKSUM_FILENAME}: ${relPosix}`);
      continue;
    }
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      errors.push(`Invalid non-regular file for ${relPosix}`);
      continue;
    }
    const actualHash = await sha256File(full);
    if (actualHash !== expectedHash) {
      errors.push(`SHA-256 mismatch for ${relPosix}: expected ${expectedHash}, got ${actualHash}`);
    }
  }

  const actualFiles = collectReleaseFiles(dir);
  for (const file of actualFiles) {
    if (!recorded.has(file.relPosix)) {
      errors.push(`Unlisted artifact present in directory but missing from ${CHECKSUM_FILENAME}: ${file.relPosix}`);
    }
  }

  if (errors.length > 0) {
    console.error('CHECKSUM VERIFICATION FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(`CHECKSUM VERIFICATION PASSED: ${recorded.size} artifact(s) verified against ${sumPath}.`);
}

const { verify, dir } = parseArgs(process.argv.slice(2));
(verify ? verifyChecksums(dir) : generateChecksums(dir)).catch((err) => {
  console.error(`CHECKSUM ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
