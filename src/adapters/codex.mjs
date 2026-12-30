import { listCodexDescriptors, parseCodexDescriptor, getCodexSessionDetail } from '../codex-sessions.mjs';

export const codexAdapter = {
  id: 'codex',
  displayName: 'Codex',
  shortBadge: 'Codex',
  defaultHint: '默认 ~/.codex/sessions',

  async scan(customDir = '') {
    const res = await listCodexDescriptors({ customDir, limit: 150 });
    return {
      available: res.available,
      detectedPath: res.detectedPath,
      entries: res.descriptors
    };
  },

  async probe(customDir = '') {
    const res = await listCodexDescriptors({ customDir, limit: 150 });
    return {
      available: res.available,
      detectedPath: res.detectedPath,
      estimatedCount: res.descriptors.length
    };
  },

  async listEntries(customDir = '') {
    const res = await listCodexDescriptors({ customDir, limit: 150 });
    return res.descriptors;
  },

  async parseEntry(entry, includeFullText = false) {
    return parseCodexDescriptor(entry, includeFullText);
  },

  async getDetailByRawId(rawId) {
    return getCodexSessionDetail(rawId);
  }
};
