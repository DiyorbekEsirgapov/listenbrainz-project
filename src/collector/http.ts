import { ENDPOINT } from './validate';

export type HttpResult = { status: number | null; text: string; error: string | null; retryAfterSeconds: number };
export function userAgent(contact: string | undefined): string {
  if (!contact || /[\r\n\s()]/.test(contact) || /example\.(com|org|net)|replace_|your_/i.test(contact)) {
    throw new Error('Set LB_CONTACT to a real contact email or HTTPS contact URL');
  }
  if (contact.startsWith('https://')) {
    const url = new URL(contact);
    if (url.username || url.password || url.search || url.hash || !url.hostname.includes('.')) throw new Error('Invalid contact URL');
  } else if (!/^[A-Za-z0-9.!#$%&'*+\/=^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(contact)) {
    throw new Error('Invalid contact email');
  }
  return `ListenBrainzUniversityProject/0.2.0 (${contact})`;
}
export function retryDelay(headers: Headers, now: number): number {
  const delays = [1.1]; // At least one second between calls, including across manual invocations.
  const retry = headers.get('retry-after');
  if (retry) {
    if (/^\d+$/.test(retry)) delays.push(Number(retry));
    else { const date = Date.parse(retry); if (Number.isFinite(date)) delays.push(Math.max(0, (date - now) / 1000)); }
  }
  if (headers.get('x-ratelimit-remaining') === '0') {
    const resetIn = Number(headers.get('x-ratelimit-reset-in'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (resetIn > 0 && Number.isFinite(resetIn)) delays.push(resetIn);
    else if (reset > 0 && Number.isFinite(reset)) delays.push(Math.max(0, reset - now / 1000));
  }
  // Malformed/absurd server values must not overflow Date or timer arithmetic.
  return Math.ceil(Math.min(365 * 86400, Math.max(...delays)));
}
export async function requestOnce(agent: string, timeoutMs: number, fetcher: typeof fetch = fetch): Promise<HttpResult> {
  let status: number | null = null;
  let retryAfterSeconds = 2;
  try {
    const response = await fetcher(ENDPOINT, {
      method: 'GET', headers: { 'User-Agent': agent, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    });
    status = response.status;
    retryAfterSeconds = retryDelay(response.headers, Date.now());
    // Stream with a hard limit instead of allocating an unbounded body.
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > 2 * 1024 * 1024) {
            await reader.cancel();
            return { status, text: '', error: 'RESPONSE_TOO_LARGE', retryAfterSeconds };
          }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const error = status === 429 ? 'RATE_LIMITED' : status !== 200 ? `HTTP_${status}` : null;
    return { status, text, error, retryAfterSeconds };
  } catch (error) {
    const causeCode = (error as { cause?: { code?: string } })?.cause?.code;
    const networkCode = causeCode && /^(ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EACCES|ENETUNREACH|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/.test(causeCode)
      ? `NETWORK_${causeCode}` : 'NETWORK_ERROR';
    return { status, text: '', error: error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)
      ? 'REQUEST_TIMEOUT' : networkCode, retryAfterSeconds };
  }
}
