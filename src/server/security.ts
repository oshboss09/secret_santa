import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';

const BCRYPT_ROUNDS = 10;

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, hash: string | null): boolean {
  if (!hash) return false;
  return bcrypt.compareSync(password, hash);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isRequestSecure(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return req.secure;
}

export const SESSION_COOKIE_NAME = 'hearth_session';

export function setSessionCookie(req: Request, res: Response, token: string, maxAgeMs: number): void {
  const secure = isRequestSecure(req);
  const expires = new Date(Date.now() + maxAgeMs);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Path=/`,
    `HttpOnly`,
    `Expires=${expires.toUTCString()}`,
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestSecure(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    `Path=/`,
    `HttpOnly`,
    `Max-Age=0`,
    `Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function isOriginAllowed(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients without Origin still must pass CSRF token check
  try {
    const parsed = new URL(origin);
    const forwardedHost = req.headers['x-forwarded-host'];
    const hostHeader = typeof forwardedHost === 'string'
      ? forwardedHost.split(',')[0].trim()
      : req.headers.host;
    if (!hostHeader) return false;
    return parsed.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Simple in-memory sliding-window rate limiter.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts: number, windowMs: number) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  public check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= this.maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000));
      this.hits.set(key, list);
      return { allowed: false, retryAfterSec };
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits.entries()) {
        if (v.length === 0 || v[v.length - 1] <= cutoff) {
          this.hits.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  public reset(key: string): void {
    this.hits.delete(key);
  }
}

/**
 * Parses CSV text with quoted field support.
 * Expected columns: name, email, department (optional), role (optional).
 */
export interface CsvParticipantRow {
  name: string;
  email: string;
  department: string;
}

export function parseParticipantsCsv(csvText: string): {
  rows: CsvParticipantRow[];
  errors: string[];
} {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const normalized = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        lines.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) {
    lines.push(row);
  }

  if (lines.length === 0) {
    return { rows: [], errors: ['CSV file is empty.'] };
  }

  // Detect optional header row
  const first = lines[0].map((c) => c.toLowerCase().replace(/[^a-z]/g, ''));
  let nameIdx = 0;
  let emailIdx = 1;
  let deptIdx = 2;
  let startRow = 0;

  if (first.some((h) => h.includes('email') || h === 'name' || h === 'fullname')) {
    startRow = 1;
    nameIdx = first.findIndex((h) => h === 'name' || h === 'fullname' || h.includes('name'));
    emailIdx = first.findIndex((h) => h.includes('email'));
    deptIdx = first.findIndex((h) => h.includes('dept') || h.includes('department') || h.includes('team'));
    if (nameIdx < 0 || emailIdx < 0) {
      return {
        rows: [],
        errors: ['CSV header must include at least "name" and "email" columns.'],
      };
    }
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const rows: CsvParticipantRow[] = [];
  const errors: string[] = [];
  const seenEmails = new Set<string>();

  const maxRows = 500;
  for (let i = startRow; i < lines.length; i++) {
    if (rows.length >= maxRows) {
      errors.push(`Import capped at ${maxRows} rows per upload.`);
      break;
    }
    const cols = lines[i];
    const name = (cols[nameIdx] ?? '').trim();
    const email = (cols[emailIdx] ?? '').trim().toLowerCase();
    const department = deptIdx >= 0 ? (cols[deptIdx] ?? '').trim() : '';

    if (!name) {
      errors.push(`Row ${i + 1}: missing name.`);
      continue;
    }
    if (!email || !emailRegex.test(email)) {
      errors.push(`Row ${i + 1}: invalid email "${email || '(empty)'}".`);
      continue;
    }
    if (seenEmails.has(email)) {
      errors.push(`Row ${i + 1}: duplicate email "${email}" in CSV.`);
      continue;
    }
    seenEmails.add(email);
    rows.push({
      name: name.slice(0, 120),
      email: email.slice(0, 200),
      department: department.slice(0, 100),
    });
  }

  return { rows, errors };
}

export function getAppBaseUrl(req?: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured.startsWith('http')) {
    return configured.replace(/\/+$/, '');
  }
  if (req) {
    const proto = isRequestSecure(req) ? 'https' : 'http';
    const forwardedHost = req.headers['x-forwarded-host'];
    const host = typeof forwardedHost === 'string'
      ? forwardedHost.split(',')[0].trim()
      : req.headers.host;
    if (host) {
      return `${proto}://${host}`;
    }
  }
  return 'http://localhost:3000';
}
