import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let cachedKey: Buffer | null = null;

function getInviteEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;

  const secret = process.env.SESSION_SECRET?.trim();
  if (secret) {
    cachedKey = crypto.createHash('sha256').update(`invite-link:${secret}`).digest();
    return cachedKey;
  }

  const dbPath = process.env.DATABASE_PATH?.trim()
    ? path.resolve(process.cwd(), process.env.DATABASE_PATH.trim())
    : path.resolve(process.cwd(), 'data', 'hearth-exchange.db');
  const keyDir = path.dirname(dbPath);
  const keyFile = path.join(keyDir, '.invite_key');

  if (!fs.existsSync(keyDir)) {
    fs.mkdirSync(keyDir, { recursive: true });
  }

  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim();
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 32) {
      cachedKey = buf;
      return cachedKey;
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, generated.toString('base64'), { mode: 0o600 });
  cachedKey = generated;
  return cachedKey;
}

/**
 * Encrypts a single-use invite token for temporary Admin copy/share retrieval.
 * Verification on sign-in always checks `invite_tokens.token_hash` (SHA-256),
 * and this ciphertext is wiped immediately when the token is used or revoked.
 */
export function encryptInviteToken(rawToken: string, keyOverride?: Buffer): string {
  const key = keyOverride ?? getInviteEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptInviteToken(payload: string | null | undefined, keyOverride?: Buffer): string | null {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const key = keyOverride ?? getInviteEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function resetInviteKeyCacheForTest(): void {
  cachedKey = null;
}
