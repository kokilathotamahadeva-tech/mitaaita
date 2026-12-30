import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeAnnouncement } from '../src/announcement.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'data' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (!exts || exts.some((e) => entry.name.toLowerCase().endsWith(e))) out.push(full);
  }
  return out;
}

const errors = [];

// 1. Removed files must stay gone
for (const gone of ['src/updater.mjs', 'update-config.json', 'installer/SetupProgram.cs', 'installer/UninstallProgram.cs']) {
  if (fs.existsSync(path.join(ROOT, gone))) {
    errors.push(`Forbidden legacy file still exists: ${gone}`);
  }
}

// 2. Scan runtime, frontend, launcher, installer for aggressive / AV-triggering patterns
const scanDirs = ['src', 'public', 'launcher', 'installer'];
const forbiddenPatterns = [
  { name: 'powershell.exe invocation', re: /powershell\.exe/i },
  { name: 'cmd.exe invocation', re: /\bcmd\.exe\b/i },
  { name: 'WScript.Shell COM', re: /WScript\.Shell/i },
  { name: 'VBScript file reference', re: /\.vbs\b/i },
  { name: 'PE-in-PE GetManifestResourceStream', re: /GetManifestResourceStream/i },
  { name: 'Cross-process Process.Kill', re: /GetProcessesByName|\b\.Kill\(\)/i, dirs: ['launcher', 'installer'] },
  { name: 'Hot-update exit code 42', re: /ExitCode\s*==\s*42|process\.exit\(\s*42\s*\)/i },
  { name: 'Removed /api/update endpoint', re: /\/api\/update\//i },
  { name: 'Removed /api/sync-bank endpoint', re: /\/api\/sync-bank/i },
  { name: 'Removed /api/clipboard backend endpoint', re: /\/api\/clipboard/i },
  { name: 'Permanent hide announcement button', re: /btn-welcome-never|mita_welcome_dismissed/i }
];

for (const dirName of scanDirs) {
  const files = walkFiles(path.join(ROOT, dirName), ['.mjs', '.js', '.html', '.css', '.cs', '.iss', '.json', '.manifest']);
  for (const fp of files) {
    const rel = path.relative(ROOT, fp).replace(/\\/g, '/');
    const text = fs.readFileSync(fp, 'utf8');
    for (const rule of forbiddenPatterns) {
      if (rule.dirs && !rule.dirs.includes(dirName)) continue;
      if (rule.re.test(text)) {
        errors.push(`[${rule.name}] matched in ${rel}`);
      }
    }
  }
}

// 3. Required standard Windows manifest & announcement.json
const manifestPath = path.join(ROOT, 'launcher', 'app.manifest');
if (!fs.existsSync(manifestPath) || !fs.readFileSync(manifestPath, 'utf8').includes('asInvoker')) {
  errors.push('launcher/app.manifest missing or lacks asInvoker declaration');
}

const annPath = path.join(ROOT, 'announcement.json');
if (!fs.existsSync(annPath)) {
  errors.push('announcement.json missing at repository root');
} else {
  const clean = sanitizeAnnouncement(JSON.parse(fs.readFileSync(annPath, 'utf8')));
  if (!clean.title || !clean.adCard?.url?.startsWith('https://')) {
    errors.push('announcement.json failed schema validation');
  }
}

if (errors.length) {
  console.error('[av-hygiene] FAILED:\n - ' + errors.join('\n - '));
  process.exit(1);
}

console.log('[av-hygiene] ALL ZERO-AGGRESSION & SINGLE-INTERFACE CHECKS PASSED!');
console.log('[av-hygiene] Verified: 0 powershell.exe | 0 cmd.exe | 0 WScript.Shell | 0 .vbs | 0 Process.Kill in launcher/installer | 0 PE-in-PE dropper | 0 self-update/overwrite | asInvoker manifest present | announcement always-show enforced');
