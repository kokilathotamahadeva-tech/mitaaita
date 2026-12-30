import path from 'node:path';

export const USER_FRICTION_PATTERNS = [
  { label: '不对/错了', re: /(?:不对|错了|搞错了|不是这样|理解错了|答非所问)/i },
  { label: '还是报错', re: /(?:还是报错|依然报错|仍然失败|还是不行|没生效|没解决|还是有问题)/i },
  { label: '重新来', re: /(?:重新来|重做|重改|再仔细看|重新排查|重新检查)/i },
  { label: '遗漏要求', re: /(?:你漏了|漏掉了|没按要求|忘了改|没改完|少了一个)/i },
  { label: '不要乱改', re: /(?:不要乱改|别乱动|别删|别改这个)/i },
  { label: 'English fix', re: /\b(?:still broken|wrong again|not working|you missed|try again|still failing)\b/i }
];

const KEYWORD_STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去',
  '你', '会', '着', '没有', '看', '好', '自己', '这', '那', '里', '为', '与', '对', '把', '让', '给', '请', '帮我', '一下',
  '可以', '这个', '那个', '怎么', '什么', '目前', '当前', '现在', '需要', '进行', '以及', '或者', '如果', '已经', '我们',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'are', 'was', 'were', 'will', 'can', 'not', 'you', 'your',
  'please', 'help', 'make', 'need', 'want', 'into', 'about', 'just', 'then', 'than', 'also', 'when', 'what', 'how'
]);

export function cleanPromptText(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<command-message>[\s\S]*?<\/command-message>/gi, ' ')
    .replace(/<local-command-stdout>[\s\S]*?<\/local-command-stdout>/gi, ' ')
    .replace(/```[\s\S]*?```/g, (m) => {
      const inner = m.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim();
      return inner.length <= 160 ? ` ${inner} ` : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

export function extractExcerpt(text, maxLen = 130) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

export function extractKeyPhrases(text, maxCount = 3) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const phrases = [];
  const seen = new Set();

  const backticks = clean.match(/`([^`]{2,32})`/g) || [];
  for (const m of backticks) {
    const tok = m.slice(1, -1).trim();
    if (tok && !seen.has(tok.toLowerCase())) {
      seen.add(tok.toLowerCase());
      phrases.push(tok);
      if (phrases.length >= maxCount) return phrases;
    }
  }

  const tokens = clean.match(/[\u4e00-\u9fa5]{2,8}|[A-Za-z][A-Za-z0-9._-]{2,24}/g) || [];
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (KEYWORD_STOPWORDS.has(low) || seen.has(low) || /^\d+$/.test(tok)) continue;
    seen.add(low);
    phrases.push(tok);
    if (phrases.length >= maxCount) break;
  }
  return phrases;
}

export function detectUserFriction(text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 900) return [];
  const hits = [];
  for (const p of USER_FRICTION_PATTERNS) {
    if (p.re.test(clean)) hits.push(p.label);
  }
  return hits;
}

export function workspaceNameFromCwd(cwd, fallback = '默认工作区') {
  const s = String(cwd || '').trim();
  if (!s) return fallback;
  return path.basename(s.replace(/[\\/]+$/, '')) || fallback;
}

export function buildSegmentsFromTurns(turns) {
  const segments = [];
  const modelsUsed = [];
  const effortsUsed = [];
  let prevModel = null;

  for (const t of turns) {
    const m = t.model || '未记录模型';
    const e = t.effort || 'default';
    if (!modelsUsed.includes(m)) modelsUsed.push(m);
    if (e !== 'default' && !effortsUsed.includes(e)) effortsUsed.push(e);

    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.model === m) {
      lastSeg.endTime = t.timestamp;
      lastSeg.endTurn = t.turnIndex;
      lastSeg.userTurns += 1;
      lastSeg.tokens += t.tokensDelta || 0;
      lastSeg.outputTokens += t.outputTokensDelta || 0;
      lastSeg.reasoningTokens += t.reasoningTokensDelta || 0;
      if ((t.contextTokens || 0) > lastSeg.maxContextTokens) lastSeg.maxContextTokens = t.contextTokens || 0;
      if (t.frictionHits?.length) lastSeg.frictionTurns += 1;
      lastSeg.toolErrors += t.toolErrors || 0;
      t.segmentIndex = lastSeg.segmentIndex;
      for (const kw of t.keyPhrases || []) {
        if (lastSeg.keyPhrases.length < 5 && !lastSeg.keyPhrases.includes(kw)) lastSeg.keyPhrases.push(kw);
      }
    } else {
      if (prevModel && prevModel !== '未记录模型' && m !== '未记录模型' && prevModel !== m) {
        t.switchedBeforeTurn = { fromModel: prevModel, toModel: m, timestamp: t.timestamp };
      }
      const segIdx = segments.length + 1;
      t.segmentIndex = segIdx;
      segments.push({
        segmentIndex: segIdx,
        model: m,
        effort: e,
        startTime: t.timestamp,
        endTime: t.timestamp,
        startTurn: t.turnIndex,
        endTurn: t.turnIndex,
        userTurns: 1,
        tokens: t.tokensDelta || 0,
        outputTokens: t.outputTokensDelta || 0,
        reasoningTokens: t.reasoningTokensDelta || 0,
        maxContextTokens: t.contextTokens || 0,
        frictionTurns: t.frictionHits?.length ? 1 : 0,
        toolErrors: t.toolErrors || 0,
        keyPhrases: [...(t.keyPhrases || [])]
      });
    }
    if (m !== '未记录模型') prevModel = m;
  }

  const totalTurnCount = Math.max(1, turns.length);
  for (const seg of segments) {
    seg.sharePct = Math.round((seg.userTurns / totalTurnCount) * 1000) / 10;
    const t0 = Date.parse(seg.startTime || '');
    const t1 = Date.parse(seg.endTime || '');
    seg.durationMs = !Number.isNaN(t0) && !Number.isNaN(t1) && t1 >= t0 ? t1 - t0 : 0;
  }

  return { segments, modelsUsed, effortsUsed };
}

export function finalizeNormalizedSession({
  vendor,
  id,
  title,
  titleSource = 'first_prompt',
  cwd = '',
  workspaceName = '',
  startedAt,
  updatedAt,
  turns = [],
  totalToolErrors = 0,
  totalInput = 0,
  totalOutput = 0,
  totalReasoning = 0,
  maxContextTokens = 0
}) {
  const { segments, modelsUsed, effortsUsed } = buildSegmentsFromTurns(turns);
  const primaryModel = segments.length ? segments[segments.length - 1].model : '未记录模型';
  const finalUpdated = updatedAt || turns[turns.length - 1]?.timestamp || new Date().toISOString();
  const finalStarted = startedAt || turns[0]?.timestamp || finalUpdated;
  const cleanTitle = (title || turns[0]?.promptExcerpt || `${vendor} ${String(id).slice(0, 8)}`).trim();

  return {
    id: String(id),
    sessionId: String(id),
    vendor,
    title: cleanTitle,
    titleSource,
    workspaceName: workspaceName || workspaceNameFromCwd(cwd, vendor),
    cwd,
    startedAt: finalStarted,
    updatedAt: finalUpdated,
    recencyAtMs: Date.parse(finalUpdated) || 0,
    isPinned: false,
    primaryModel,
    modelsUsed,
    effortsUsed,
    segments,
    turns,
    userTurns: turns.length,
    totalToolErrors,
    maxContextTokens,
    usage: { inputTokens: totalInput, outputTokens: totalOutput, reasoningTokens: totalReasoning },
    hasFingerprintSequence: false
  };
}
