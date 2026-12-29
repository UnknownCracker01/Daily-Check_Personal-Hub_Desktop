import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const errors = [];

function check(cond, msg) {
  if (!cond) {
    errors.push(msg);
  }
}

// 1. Required Section 2 directories
const requiredDirs = [
  'Backend/Models', 'Backend/Views', 'Backend/Controllers',
  'Frontend/UI_Design/WebsiteBase', 'Frontend/UI_Design/ApplicationBase', 'Frontend/UI_Design/GameBase',
  'Frontend/CoreFeatures/Overview', 'Frontend/CoreFeatures/TaskManager', 'Frontend/CoreFeatures/Skills',
  'Frontend/CoreFeatures/LearningHistory', 'Frontend/CoreFeatures/Diary', 'Frontend/CoreFeatures/Planners',
  'Frontend/CoreFeatures/Roadmap', 'Frontend/CoreFeatures/Rubric', 'Frontend/CoreFeatures/Analytics',
  'Frontend/CoreFeatures/AIAgent', 'Frontend/CoreFeatures/Dropdowns', 'Frontend/CoreFeatures/Settings',
  'Frontend/CoreFeatures/Plugins', 'Frontend/CoreFeatures/Guide', 'Frontend/CoreFeatures/SharedUI',
  'Frontend/public/assets/images', 'Frontend/public/assets/svg',
  'Database', 'Setter', 'Storage',
  'Security/Validators', 'Security/Middleware', 'Security/Crypto', 'Security/Keyring',
  'ErrorHandling',
  'AIAgent/Providers', 'AIAgent/ReadMode', 'AIAgent/ModifyMode', 'AIAgent/UsageTracker', 'AIAgent/Permissions',
  'Roadmap', 'Rubric', 'Analytics',
  'Dropdowns/OfficeWorker', 'Dropdowns/SchoolStudent', 'Dropdowns/CollegeStudent',
  'Settings', 'Plugins', 'Custom',
  'Testing/Features', 'Testing/Security', 'Testing/Integration', 'Testing/Compatibility',
  'Wrap', 'Docs/AI', 'Docs/User', 'Docs/Dev', 'AgentLogs',
];
for (const d of requiredDirs) {
  check(fs.existsSync(path.join(root, d)), `Missing required directory: ${d}`);
}

// 2. Zero .map sourcemaps in Frontend/dist and Wrap/dist
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

for (const distName of ['Frontend/dist', 'Wrap/dist']) {
  const files = walk(path.join(root, distName));
  check(files.length > 0, `Build output missing or empty: ${distName}`);
  const maps = files.filter((f) => f.endsWith('.map'));
  check(maps.length === 0, `Sourcemap files leaked into ${distName}: ${maps.join(', ')}`);
}

// 3. Zero external CDN tags in Frontend/dist/index.html & CSS
const htmlPath = path.join(root, 'Frontend', 'dist', 'index.html');
if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  check(!/(src|href)=["']https?:\/\//i.test(html), 'External HTTP/HTTPS CDN link found in Frontend/dist/index.html');
}
for (const f of walk(path.join(root, 'Frontend', 'dist')).filter((x) => x.endsWith('.css'))) {
  const css = fs.readFileSync(f, 'utf8');
  check(!/url\(\s*['"]?https?:\/\//i.test(css), `External CSS URL found in ${f}`);
}

// 4. Strict CSP connect-src 'none' present in Wrap
const protoSrc = fs.readFileSync(path.join(root, 'Wrap', 'src', 'protocol.ts'), 'utf8');
check(protoSrc.includes("connect-src 'none'"), "Missing connect-src 'none' in Wrap/src/protocol.ts");

// 5. WRAP_MANIFEST.md exclusions reflected in Wrap/electron-builder.yml
const builderYml = fs.readFileSync(path.join(root, 'Wrap', 'electron-builder.yml'), 'utf8');
for (const excl of ['!.github/**', '!Backend/**', '!Database/**', '!Security/**', '!Storage/**', '!Testing/**', '!Docs/AI/**', '!AgentLogs/**', '!scripts/**', '!**/*.map']) {
  check(builderYml.includes(excl), `electron-builder.yml missing exclusion: ${excl}`);
}

// 6. Custom CSS disabled by default in v1
const customPolicy = JSON.parse(fs.readFileSync(path.join(root, 'Custom', 'policy.json'), 'utf8'));
check(customPolicy.enabled === false, 'Custom/policy.json must have enabled: false in v1');

// 7. No tracked .db, .key, .secret, .pem, .map files in git
try {
  const tracked = execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = tracked.filter((f) => /\.(db|db-wal|db-shm|key|pem|secret|map)$/i.test(f));
  check(bad.length === 0, `Sensitive/artifact files tracked in git: ${bad.join(', ')}`);
} catch (err) {
  check(false, `Failed to inspect git tracked files: ${err.message}`);
}

if (errors.length > 0) {
  console.error('HYGIENE CHECK FAILED:');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}
console.log('HYGIENE CHECK PASSED: layout, zero sourcemaps, zero CDNs, CSP, manifest parity, and git hygiene verified.');
