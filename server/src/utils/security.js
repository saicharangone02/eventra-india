import crypto from 'crypto';
import path from 'path';

/**
 * Constant-time string comparison via SHA-256 digests so lengths never leak.
 */
export function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.length || !b.length) {
    return false;
  }
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Escapes regex metacharacters and bounds length to prevent ReDoS on MongoDB queries.
 */
export function escapeRegex(value, maxLen = 80) {
  return String(value || '')
    .trim()
    .slice(0, maxLen)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createSafeSearchRegex(value, flags = 'i', maxLen = 80) {
  const escaped = escapeRegex(value, maxLen);
  return escaped ? new RegExp(escaped, flags) : null;
}

/**
 * Resolves a storage key strictly within rootDir, blocking path traversal and .meta.json leaks.
 */
export function resolveSafeStoragePath(rootDir, unsafeKey) {
  const raw = String(unsafeKey || '');
  if (
    !raw ||
    raw.includes('\0') ||
    raw.includes('..') ||
    raw.startsWith('/') ||
    raw.startsWith('\\') ||
    raw.endsWith('.meta.json')
  ) {
    throw new Error('Invalid storage asset key.');
  }
  const base = path.resolve(rootDir);
  const resolved = path.resolve(base, raw.replace(/^[/\\]+/, ''));
  if (!resolved.startsWith(`${base}${path.sep}`)) {
    throw new Error('Storage path traversal blocked.');
  }
  return resolved;
}

/**
 * Validates that newly created or reset passwords have at least 6 characters
 * (letters, numbers, and special characters allowed).
 */
export function isValidMinPassword(value, minLen = 6, maxLen = 128) {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

export function ensureMinLengthPassword(value, ApiErrorClass, minLen = 6) {
  if (!isValidMinPassword(value, minLen)) {
    throw new ApiErrorClass(
      400,
      `Password must be at least ${minLen} characters long (letters, numbers, or special characters allowed).`
    );
  }
}
