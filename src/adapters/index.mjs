import { codexAdapter } from './codex.mjs';
import { antigravityAdapter } from './antigravity.mjs';
import { claudeCodeAdapter } from './claude-code.mjs';
import { cursorAdapter } from './cursor.mjs';
import { geminiCliAdapter } from './gemini-cli.mjs';
import { clineAdapter } from './cline-roo.mjs';

export const ADAPTERS = [
  codexAdapter,
  antigravityAdapter,
  claudeCodeAdapter,
  cursorAdapter,
  geminiCliAdapter,
  clineAdapter
];

export const ADAPTER_MAP = new Map(ADAPTERS.map((a) => [a.id, a]));

export function getAdapter(vendorId) {
  return ADAPTER_MAP.get(vendorId) || null;
}
