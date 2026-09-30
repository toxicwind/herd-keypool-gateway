import { createHash } from 'node:crypto';

export function fingerprint(value) {
  if (!value || typeof value !== 'string') return 'empty';
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

const SECRET_PREFIXES = ['gsk_', 'sk-', 'sk-ant-', 'xai-', 'nvapi-', 'AIza', 'AKIA', 'xox', 'AQ.'];
const BASE64_OR_HEX_RE = /^[A-Za-z0-9_\-+=.]+$/;

export function looksLikeSecret(value) {
  if (typeof value !== 'string') return false;
  let val = value;
  if (val.startsWith('Bearer ')) {
    val = val.slice(7).trim();
  }
  for (const prefix of SECRET_PREFIXES) {
    if (val.startsWith(prefix) && val.length >= 20) return true;
  }
  if (val.length >= 32 && BASE64_OR_HEX_RE.test(val)) {
    if (!/[/: \t\n]/.test(value)) return true;
  }
  return false;
}

export function scrubAuditDetail(detail) {
  if (detail === null || detail === undefined) return detail;
  if (Array.isArray(detail)) {
    return detail.map(scrubAuditDetail);
  }
  if (typeof detail === 'object') {
    const scrubbed = {};
    for (const [k, v] of Object.entries(detail)) {
      scrubbed[k] = scrubAuditDetail(v);
    }
    return scrubbed;
  }
  if (typeof detail === 'string' && looksLikeSecret(detail)) {
    return `fp:${fingerprint(detail)}`;
  }
  return detail;
}
