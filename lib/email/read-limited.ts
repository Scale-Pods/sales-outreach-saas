/**
 * Reads a request or response body as text, stopping once it passes maxBytes,
 * so an oversized body (even a chunked one with no Content-Length) is never held in memory.
 */
export async function readTextWithLimit(
  res: { headers: Headers; body: ReadableStream<Uint8Array> | null },
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return { ok: false };
  }
  if (!res.body) return { ok: true, text: '' };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false };
    }
    chunks.push(value);
  }
  return { ok: true, text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8') };
}

