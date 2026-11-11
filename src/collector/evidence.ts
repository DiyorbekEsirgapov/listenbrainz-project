import { createHash } from 'node:crypto';

// No request headers, database configuration, or raw exception objects are persisted.
export function evidence(text: string, secrets: string[] = []): { value: unknown; parsed: boolean } {
  const unicode = (value: string) => Buffer.from(value.replaceAll('\u0000', '[NUL]'), 'utf8').toString('utf8');
  function redact(text: string): string {
    for (const secret of secrets.filter((item) => item.length >= 8)) text = text.split(secret).join('[REDACTED]');
    return text.replace(/(?:authorization|set-cookie|cookie)\s*:\s*[^\r\n<]*/gi, '[REDACTED HEADER]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/postgres(?:ql)?:\/\/[^\s:/]+:[^\s@/]+@/gi, 'postgresql://[REDACTED]@')
      .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g, '[REDACTED]')
      .replace(/(authorization|password|token|cookie|secret)(["'\s:=]+)[^\s,;<]+/gi, '$1$2[REDACTED]');
  }
  function scrub(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(scrub);
    if (value !== null && typeof value === 'object') return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [unicode(key), /authorization|password|token|cookie|secret|api[_-]?key/i.test(key) ? '[REDACTED]' : scrub(item)]),
    );
    return typeof value === 'string' ? unicode(redact(value)) : value;
  }
  try { return { value: scrub(JSON.parse(text)), parsed: true }; }
  catch { return { value: { diagnostic: { body_text: redact(text).replaceAll('\u0000', '[NUL]'),
    body_sha256: createHash('sha256').update(text).digest('hex'), format: 'non_json' } }, parsed: false }; }
}
