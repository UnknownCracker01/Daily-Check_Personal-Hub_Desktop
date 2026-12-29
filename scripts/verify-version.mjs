import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function readJsonVersion(relPath) {
  const full = path.join(root, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing manifest: ${relPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
  const version = String(parsed.version ?? '').trim();
  if (!version) {
    throw new Error(`Missing "version" field in ${relPath}`);
  }
  return version;
}

function readCargoWorkspaceInfo() {
  const cargoPath = path.join(root, 'Cargo.toml');
  if (!fs.existsSync(cargoPath)) {
    throw new Error('Missing root Cargo.toml');
  }
  const content = fs.readFileSync(cargoPath, 'utf8');

  const wsPkgMatch = content.match(/\[workspace\.package\]([\s\S]*?)(?:\n\[|$)/);
  if (!wsPkgMatch) {
    throw new Error('Missing [workspace.package] section in Cargo.toml');
  }
  const verMatch = wsPkgMatch[1].match(/^\s*version\s*=\s*"([^"]+)"/m);
  if (!verMatch) {
    throw new Error('Missing version = "..." under [workspace.package] in Cargo.toml');
  }

  const membersMatch = content.match(/members\s*=\s*\[([\s\S]*?)\]/);
  const members = membersMatch
    ? Array.from(membersMatch[1].matchAll(/"([^"]+)"/g), (m) => m[1])
    : [];

  return { version: verMatch[1].trim(), members };
}

function checkCargoMemberVersion(memberDir, expectedVersion) {
  const rel = `${memberDir}/Cargo.toml`;
  const full = path.join(root, memberDir, 'Cargo.toml');
  if (!fs.existsSync(full)) {
    throw new Error(`Missing workspace crate manifest: ${rel}`);
  }
  const content = fs.readFileSync(full, 'utf8');
  if (/^\s*version\.workspace\s*=\s*true\b/m.test(content)) {
    return `${expectedVersion} (workspace)`;
  }
  const explicit = content.match(/^\s*version\s*=\s*"([^"]+)"/m);
  if (!explicit) {
    throw new Error(`Missing version declaration in ${rel}`);
  }
  return explicit[1].trim();
}

function parseCliArgs(argv) {
  let tag = '';
  let requireTag = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--require-tag') {
      requireTag = true;
    } else if (arg === '--tag') {
      tag = String(argv[i + 1] ?? '').trim();
      i += 1;
    } else if (arg.startsWith('--tag=')) {
      tag = arg.slice('--tag='.length).trim();
    }
  }
  if (!tag && process.env.RELEASE_TAG) {
    tag = process.env.RELEASE_TAG.trim();
  }
  if (!tag && process.env.GITHUB_REF?.startsWith('refs/tags/')) {
    tag = process.env.GITHUB_REF.slice('refs/tags/'.length).trim();
  }
  return { tag, requireTag };
}

try {
  const { tag, requireTag } = parseCliArgs(process.argv.slice(2));

  const rootPkgVersion = readJsonVersion('package.json');
  const frontendPkgVersion = readJsonVersion('Frontend/package.json');
  const wrapPkgVersion = readJsonVersion('Wrap/package.json');
  const cargo = readCargoWorkspaceInfo();

  const entries = [
    ['package.json', rootPkgVersion],
    ['Frontend/package.json', frontendPkgVersion],
    ['Wrap/package.json', wrapPkgVersion],
    ['Cargo.toml ([workspace.package])', cargo.version],
  ];

  const errors = [];

  if (!SEMVER_RE.test(rootPkgVersion)) {
    errors.push(`package.json version "${rootPkgVersion}" is not valid SemVer.`);
  }

  for (const [source, ver] of entries) {
    if (ver !== rootPkgVersion) {
      errors.push(`Version mismatch: ${source} has "${ver}", expected "${rootPkgVersion}" (from package.json).`);
    }
  }

  for (const member of cargo.members) {
    const memberVer = checkCargoMemberVersion(member, cargo.version);
    const normalized = memberVer.replace(/ \(workspace\)$/, '');
    if (normalized !== rootPkgVersion) {
      errors.push(`Version mismatch: ${member}/Cargo.toml has "${memberVer}", expected "${rootPkgVersion}".`);
    }
  }

  if (requireTag && !tag) {
    errors.push('Release tag check required (--require-tag), but no git tag was provided.');
  }

  if (tag) {
    if (!tag.startsWith('v')) {
      errors.push(`Git tag "${tag}" must start with "v" (expected "v${rootPkgVersion}").`);
    } else {
      const tagVersion = tag.slice(1);
      if (!SEMVER_RE.test(tagVersion)) {
        errors.push(`Git tag "${tag}" does not contain a valid SemVer version.`);
      } else if (tagVersion !== rootPkgVersion) {
        errors.push(
          `Git tag "${tag}" (version "${tagVersion}") does not match workspace manifests ("${rootPkgVersion}").`,
        );
      }
    }
  }

  if (errors.length > 0) {
    console.error('VERSION ALIGNMENT CHECK FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const tagNote = tag ? `, git tag=${tag}` : '';
  console.log(
    `VERSION ALIGNMENT PASSED: v${rootPkgVersion} synchronized across package.json, Frontend, Wrap, Cargo.toml, and ${cargo.members.length} Rust crates${tagNote}.`,
  );
} catch (err) {
  console.error(`VERSION ALIGNMENT ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
