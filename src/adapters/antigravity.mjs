import { listAntigravityDescriptors, parseAntigravityDescriptor, getAntigravitySessionDetail } from '../antigravity-sessions.mjs';

export const antigravityAdapter = {
  id: 'antigravity',
  displayName: 'Antigravity',
  shortBadge: 'AGY',
  defaultHint: '默认 ~/.gemini/antigravity',

  async scan(customDir = '') {
    const res = await listAntigravityDescriptors({ customDir, limit: 150 });
    return {
      available: res.available,
      detectedPath: res.detectedPath,
      entries: res.descriptors
    };
  },

  async probe(customDir = '') {
    const res = await listAntigravityDescriptors({ customDir, limit: 150 });
    return {
      available: res.available,
      detectedPath: res.detectedPath,
      estimatedCount: res.descriptors.length
    };
  },

  async listEntries(customDir = '') {
    const res = await listAntigravityDescriptors({ customDir, limit: 150 });
    return res.descriptors;
  },

  async parseEntry(entry, includeFullText = false) {
    return parseAntigravityDescriptor(entry, includeFullText);
  },

  async getDetailByRawId(rawId, customDir = '') {
    return getAntigravitySessionDetail(rawId, { customDir });
  }
};
