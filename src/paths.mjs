import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..');

let _cachedDataDir = null;
let _cachedAppWritable = null;

function canWriteDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function isAppRootWritable() {
  if (_cachedAppWritable !== null) return _cachedAppWritable;
  try {
    fs.accessSync(path.join(APP_ROOT, 'package.json'), fs.constants.W_OK);
    fs.accessSync(path.join(APP_ROOT, 'src'), fs.constants.W_OK);
    _cachedAppWritable = true;
  } catch {
    _cachedAppWritable = false;
  }
  return _cachedAppWritable;
}

export function getPlatformUserDataDir() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'MitaDetector');
  }
  if (process.platform === 'linux') {
    const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    return path.join(xdg, 'mita-detector');
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'MitaDetector', 'data');
}

/**
 * Resolve writable data directory for SQLite cache, settings, history, and active-port.txt.
 * - Honors MODELDIAL_DATA_DIR explicitly (used by macOS .app and Linux .deb launchers).
 * - Otherwise prefers <APP_ROOT>/data when writable (portable & Windows user-space install).
 * - Automatically falls back to OS-standard user data directory when APP_ROOT is read-only
 *   (e.g. /opt/mita-detector from Linux .deb or /Applications/米塔检测.app on macOS).
 */
export function getDataDir() {
  if (process.env.MODELDIAL_DATA_DIR && String(process.env.MODELDIAL_DATA_DIR).trim()) {
    return path.resolve(String(process.env.MODELDIAL_DATA_DIR).trim());
  }
  if (_cachedDataDir) return _cachedDataDir;
  const localData = path.join(APP_ROOT, 'data');
  if (canWriteDir(localData)) {
    _cachedDataDir = localData;
  } else {
    _cachedDataDir = getPlatformUserDataDir();
    try { fs.mkdirSync(_cachedDataDir, { recursive: true }); } catch {}
  }
  return _cachedDataDir;
}
