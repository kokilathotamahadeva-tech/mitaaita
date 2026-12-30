// Transport only. The caller still checks the decoded bytes against the frozen manifest.
export class ReferenceLoadError extends Error {
  constructor(code, status) {
    super(code === 'timeout' ? '指纹库下载超时，请重新加载。' : code === 'cancelled' ? '指纹库加载已停止，请重新加载。' : '指纹库下载失败，请重新加载。');
    this.name = 'ReferenceLoadError'; this.code = code; this.status = status;
  }
}

// timeoutMs is the longest wait without new bytes, so a slow but steady download
// keeps going; maxMs still bounds a single attempt. onProgress reports decoded bytes.
export async function readReference(url, { signal, timeoutMs = 25000, maxMs = 300000, retries = 1, fetcher = fetch, onProgress, compressed = true } = {}) {
  const original = new URL(url);
  const useGzip = compressed && original.pathname.endsWith('/data/detector.bin') && typeof DecompressionStream === 'function';
  const transport = new URL(original);
  if (useGzip) transport.pathname += '.gz';
  let fallback = false;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw new ReferenceLoadError('cancelled');
    const controller = new AbortController();
    let idle, rejectDeadline, active, settled = false;
    const stopped = new Promise((_, reject) => { rejectDeadline = reject; });
    // Also release the body, since a fetcher may ignore the abort signal.
    const stop = code => { rejectDeadline(new ReferenceLoadError(code)); controller.abort(); active?.cancel().catch(() => {}); };
    const cancelled = () => stop('cancelled');
    const alive = () => { if (settled) return; clearTimeout(idle); idle = setTimeout(() => stop('timeout'), timeoutMs); };
    signal?.addEventListener('abort', cancelled, { once: true });
    const deadline = setTimeout(() => stop('timeout'), maxMs);
    alive();
    try {
      const report = loaded => onProgress?.({ asset: original.pathname, attempt, loaded });
      const read = async () => {
        report(0);
        const response = await fetcher(fallback ? original : transport, { signal: controller.signal, cache: attempt ? 'reload' : 'default' });
        alive();
        // Older/static preview servers may not have the generated transport. Only a missing
        // optional gzip file permits fallback; bad data still fails the manifest check.
        if (useGzip && !fallback && response.status === 404) {
          await response.body?.cancel(); fallback = true;
          const raw = await fetcher(original, { signal: controller.signal, cache: 'default' });
          alive();
          return decode(raw, false);
        }
        return decode(response, useGzip && !fallback);
      };
      const decode = async (response, gzip) => {
        if (!response.ok) { await response.body?.cancel(); throw new ReferenceLoadError('http', response.status); }
        if (!response.body?.getReader || typeof ReadableStream !== 'function') {
          let bytes = new Uint8Array(await response.arrayBuffer());
          if (gzip && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await inflate(new Response(bytes).body);
          report(bytes.byteLength);
          return bytes;
        }
        const reader = active = response.body.getReader(), head = [];
        let peeked = 0, done = false;
        while (peeked < 2 && !done) {
          const chunk = await reader.read(); alive();
          if (chunk.done) done = true; else { head.push(chunk.value); peeked += chunk.value.byteLength; }
        }
        const first = head.length ? concat(head) : new Uint8Array();
        // Every transport chunk resets the idle timer; the decoded stream drives progress.
        let body = new ReadableStream({
          start(stream) { if (first.byteLength) stream.enqueue(first); if (done) stream.close(); },
          async pull(stream) {
            const chunk = await reader.read(); alive();
            if (chunk.done) stream.close(); else stream.enqueue(chunk.value);
          },
          cancel(reason) { return reader.cancel(reason); }
        });
        // A server can also set Content-Encoding, in which case fetch has already decoded it.
        if (gzip && first[0] === 0x1f && first[1] === 0x8b) body = body.pipeThrough(new DecompressionStream('gzip'));
        return collect(body, report);
      };
      return await Promise.race([read(), stopped]);
    } catch (error) {
      const failure = error instanceof ReferenceLoadError ? error : new ReferenceLoadError('network');
      if (signal?.aborted || failure.code === 'cancelled') throw new ReferenceLoadError('cancelled');
      if (attempt === retries || (failure.code === 'http' && ![408, 429, 500, 502, 503, 504].includes(failure.status))) throw failure;
    } finally {
      settled = true; clearTimeout(idle); clearTimeout(deadline); signal?.removeEventListener('abort', cancelled);
    }
  }
}

async function collect(body, report) {
  const reader = body.getReader(), chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.byteLength; report(loaded);
  }
  return concat(chunks);
}

const inflate = async body => new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

function concat(chunks) {
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
