import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_EVENT_ID,
  SEED_ADMIN_EMAIL,
  closeDb,
  getDb,
  writeAuditLog,
} from './src/server/db.ts';
import {
  DrawError,
  diagnoseDrawFeasibility,
  generateSecretSantaDraw,
} from './src/server/draw.ts';
import {
  SESSION_COOKIE_NAME,
  RateLimiter,
  clearSessionCookie,
  generateOpaqueToken,
  getAppBaseUrl,
  hashPassword,
  hashToken,
  isOriginAllowed,
  parseParticipantsCsv,
  safeEqualStrings,
  sanitizeExternalUrl,
  setSessionCookie,
  verifyPassword,
} from './src/server/security.ts';
import { decryptInviteToken, encryptInviteToken } from './src/server/inviteLinks.ts';
import {
  buildSsoAuthorizeUrl,
  consumeOauthState,
  createOauthState,
  exchangeSsoCodeForProfile,
  isGoogleSsoEnabled,
  isMicrosoftSsoEnabled,
  type SsoProvider,
} from './src/server/sso.ts';

const PORT = Number(process.env.PORT || '3000');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface AuthContext {
  sessionId: string;
  csrfToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    department: string;
    role: 'admin' | 'participant';
    status: 'invited' | 'joined' | 'deleted';
    avoidNotes: string;
  };
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

// Initialize DB, seed & migrate on startup
const db = getDb();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Baseline security headers (no X-Frame-Options so AI Studio preview iframe works seamlessly)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Prevent browsers and proxies from caching dynamic API responses across saves/logouts/logins
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

const loginLimiter = new RateLimiter(10, 15 * 60 * 1000);
const inviteLimiter = new RateLimiter(20, 15 * 60 * 1000);

function getClientKey(req: Request, suffix = ''): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `${ip}:${suffix}`;
}

function createSession(req: Request, res: Response, userId: string): { csrfToken: string } {
  const rawToken = generateOpaqueToken(32);
  const csrfToken = generateOpaqueToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(now.toISOString());
  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, csrf_token, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), hashToken(rawToken), userId, csrfToken, expiresAt, now.toISOString());

  setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
  return { csrfToken };
}

function loadSession(req: Request): AuthContext | null {
  const raw = req.cookies?.[SESSION_COOKIE_NAME];
  if (!raw || typeof raw !== 'string') return null;

  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
              u.id, u.email, u.name, u.department, u.role, u.status, u.avoid_notes
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(raw)) as
    | {
        session_id: string;
        csrf_token: string;
        expires_at: string;
        id: string;
        email: string;
        name: string;
        department: string;
        role: 'admin' | 'participant';
        status: 'invited' | 'joined' | 'deleted';
        avoid_notes: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now() || row.status === 'deleted') {
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(row.session_id);
    return null;
  }

  return {
    sessionId: row.session_id,
    csrfToken: row.csrf_token,
    user: {
      id: row.id,
      email: row.email,
      // Always represent admin accounts simply as "Admin"
      name: row.role === 'admin' ? 'Admin' : row.name,
      department: row.role === 'admin' ? 'IT LODHA' : row.department,
      role: row.role,
      status: row.status,
      avoidNotes: row.avoid_notes,
    },
  };
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = loadSession(req);
  if (!auth) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.auth = auth;

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: 'Request origin is not permitted.' });
      return;
    }
    const headerToken = req.headers['x-csrf-token'];
    if (
      typeof headerToken !== 'string' ||
      !safeEqualStrings(headerToken, auth.csrfToken)
    ) {
      res.status(403).json({ error: 'Invalid or missing CSRF token.' });
      return;
    }
  }

  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access is required for this action.' });
    return;
  }
  next();
}

function getFixedPair(): [string, string] | null {
  const row = db
    .prepare(`SELECT fixed_pair_a_id, fixed_pair_b_id FROM events WHERE id = ?`)
    .get(DEFAULT_EVENT_ID) as { fixed_pair_a_id: string | null; fixed_pair_b_id: string | null } | undefined;
  if (row?.fixed_pair_a_id && row?.fixed_pair_b_id) {
    return [row.fixed_pair_a_id, row.fixed_pair_b_id];
  }
  return null;
}

function getEventRow() {
  const row = db
    .prepare(
      `SELECT id, name, budget_min, budget_max, currency, exchange_date, wishlist_deadline,
              rules, is_locked, draw_completed_at, updated_at
       FROM events WHERE id = ?`
    )
    .get(DEFAULT_EVENT_ID) as {
    id: string;
    name: string;
    budget_min: number;
    budget_max: number;
    currency: string;
    exchange_date: string;
    wishlist_deadline: string;
    rules: string;
    is_locked: number;
    draw_completed_at: string | null;
    updated_at: string;
  };
  return {
    id: row.id,
    name: row.name,
    budgetMin: row.budget_min,
    budgetMax: row.budget_max,
    currency: row.currency,
    exchangeDate: row.exchange_date,
    wishlistDeadline: row.wishlist_deadline,
    rules: row.rules,
    isLocked: Boolean(row.is_locked),
    drawCompletedAt: row.draw_completed_at,
    updatedAt: row.updated_at,
  };
}

function isAdminSetupRequired(): boolean {
  if (process.env.SEED_ADMIN_PASSWORD?.trim()) return false;
  const admin = db
    .prepare(`SELECT password_hash FROM users WHERE role = 'admin' LIMIT 1`)
    .get() as { password_hash: string | null } | undefined;
  return Boolean(admin && !admin.password_hash);
}

function getAdminEmail(): string {
  const admin = db
    .prepare(`SELECT email FROM users WHERE role = 'admin' LIMIT 1`)
    .get() as { email: string } | undefined;
  return admin?.email ?? SEED_ADMIN_EMAIL;
}

function issueInviteForUser(
  req: Request,
  userId: string
): { inviteLinkPath: string; inviteUrl: string; expiresAt: string } {
  const now = new Date();
  const isoNow = now.toISOString();
  // Invalidate and wipe any previously unused invite token for this user
  db.prepare(`UPDATE invite_tokens SET used_at = ?, token_encrypted = NULL WHERE user_id = ? AND used_at IS NULL`).run(
    isoNow,
    userId
  );

  const rawToken = generateOpaqueToken(24);
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
  const inviteLinkPath = `/invite?token=${rawToken}`;
  const inviteUrl = `${getAppBaseUrl(req)}${inviteLinkPath}`;

  db.prepare(
    `INSERT INTO invite_tokens (id, user_id, token_hash, token_encrypted, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)`
  ).run(crypto.randomUUID(), userId, hashToken(rawToken), encryptInviteToken(rawToken), expiresAt, isoNow);

  return { inviteLinkPath, inviteUrl, expiresAt };
}

function buildAdminInviteItem(
  req: Request,
  user: { id: string; name: string; email: string; department: string; status: 'invited' | 'joined' | 'deleted' }
) {
  const baseUrl = getAppBaseUrl(req);
  const latest = db
    .prepare(
      `SELECT token_encrypted, expires_at
       FROM invite_tokens
       WHERE user_id = ? AND used_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(user.id) as { token_encrypted: string | null; expires_at: string } | undefined;

  if (!latest || !latest.token_encrypted) {
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      department: user.department,
      status: user.status,
      inviteLinkPath: null,
      inviteUrl: null,
      expiresAt: null,
      isExpired: false,
    };
  }

  const isExpired = new Date(latest.expires_at).getTime() <= Date.now();
  if (isExpired) {
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      department: user.department,
      status: user.status,
      inviteLinkPath: null,
      inviteUrl: null,
      expiresAt: latest.expires_at,
      isExpired: true,
    };
  }

  const rawToken = decryptInviteToken(latest.token_encrypted);
  if (!rawToken) {
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      department: user.department,
      status: user.status,
      inviteLinkPath: null,
      inviteUrl: null,
      expiresAt: null,
      isExpired: false,
    };
  }

  const inviteLinkPath = `/invite?token=${rawToken}`;
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    department: user.department,
    status: user.status,
    inviteLinkPath,
    inviteUrl: `${baseUrl}${inviteLinkPath}`,
    expiresAt: latest.expires_at,
    isExpired: false,
  };
}

function getAllAdminInvites(req: Request) {
  const users = db
    .prepare(
      `SELECT id, name, email, department, status
       FROM users
       WHERE role = 'participant' AND status != 'deleted'
       ORDER BY name ASC`
    )
    .all() as Array<{
    id: string;
    name: string;
    email: string;
    department: string;
    status: 'invited' | 'joined' | 'deleted';
  }>;
  return users.map((u) => buildAdminInviteItem(req, u));
}

function getParticipantIds(): string[] {
  const rows = db
    .prepare(`SELECT id FROM users WHERE role = 'participant' AND status != 'deleted' ORDER BY name ASC`)
    .all() as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

function firstZodError(issues: Array<{ message: string }>): string {
  return issues[0]?.message || 'Invalid input.';
}

// =========================================================================
// Auth Endpoints (Public)
// =========================================================================

app.get('/api/auth/config', (_req, res) => {
  res.json({
    adminSetupRequired: isAdminSetupRequired(),
    seedAdminEmail: getAdminEmail(),
    googleSsoEnabled: isGoogleSsoEnabled(),
    microsoftSsoEnabled: isMicrosoftSsoEnabled(),
  });
});

app.get('/api/auth/me', (req, res) => {
  const auth = loadSession(req);
  if (!auth) {
    res.status(401).json({ error: 'Not authenticated.' });
    return;
  }
  const event = getEventRow();
  res.json({
    user: auth.user,
    csrfToken: auth.csrfToken,
    event,
  });
});

app.post('/api/auth/setup-admin', (req, res) => {
  if (!isOriginAllowed(req)) {
    res.status(403).json({ error: 'Request origin is not permitted.' });
    return;
  }

  const schema = z.object({
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  if (!isAdminSetupRequired()) {
    res.status(409).json({ error: 'Admin account is already configured.' });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE users
       SET name = 'Admin',
           department = 'IT LODHA',
           password_hash = ?,
           status = 'joined',
           joined_at = COALESCE(joined_at, ?)
       WHERE role = 'admin' AND password_hash IS NULL`
    )
    .run(hashPassword(parsed.data.password), now);

  if (result.changes === 0) {
    res.status(409).json({ error: 'Admin account is already configured.' });
    return;
  }

  const admin = db
    .prepare(`SELECT id, email, department, role, status, avoid_notes FROM users WHERE role = 'admin' LIMIT 1`)
    .get() as {
    id: string;
    email: string;
    department: string;
    role: 'admin';
    status: 'joined';
    avoid_notes: string;
  };

  writeAuditLog(db, { id: admin.id, name: 'Admin' }, 'admin_setup', 'Admin password claimed via first-run setup.');

  const { csrfToken } = createSession(req, res, admin.id);
  res.status(201).json({
    user: {
      id: admin.id,
      email: admin.email,
      name: 'Admin',
      department: 'IT LODHA',
      role: admin.role,
      status: admin.status,
      avoidNotes: admin.avoid_notes,
    },
    csrfToken,
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!isOriginAllowed(req)) {
    res.status(403).json({ error: 'Request origin is not permitted.' });
    return;
  }

  const schema = z.object({
    email: z
      .string()
      .trim()
      .min(1, 'Please enter your work email or Admin ID.')
      .max(200)
      .refine(
        (val) => val.toLowerCase() === 'admin' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
        'Please enter a valid work email or Admin ID.'
      ),
    password: z.string().min(1, 'Please enter your password.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const limitKey = getClientKey(req, normalizedEmail);
  const limit = loginLimiter.check(limitKey);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({
      error: `Too many sign-in attempts. Please wait ${limit.retryAfterSec} seconds and try again.`,
    });
    return;
  }

  const user = db
    .prepare(
      `SELECT id, email, name, department, role, status, password_hash, avoid_notes
       FROM users WHERE LOWER(email) = LOWER(?)`
    )
    .get(normalizedEmail) as
    | {
        id: string;
        email: string;
        name: string;
        department: string;
        role: 'admin' | 'participant';
        status: 'invited' | 'joined' | 'deleted';
        password_hash: string | null;
        avoid_notes: string;
      }
    | undefined;

  if (!user || user.status === 'deleted') {
    res.status(401).json({ error: 'Invalid email or password. Access is invite-only.' });
    return;
  }

  if (!user.password_hash) {
    res.status(401).json({
      error: 'No password has been set for this invited account yet. Please use your invite link or company SSO.',
    });
    return;
  }

  if (!verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  loginLimiter.reset(limitKey);
  const { csrfToken } = createSession(req, res, user.id);

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.role === 'admin' ? 'Admin' : user.name,
      department: user.role === 'admin' ? 'IT LODHA' : user.department,
      role: user.role,
      status: user.status,
      avoidNotes: user.avoid_notes,
    },
    csrfToken,
  });
});

app.post('/api/auth/logout', (req, res) => {
  const auth = loadSession(req);
  if (auth) {
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(auth.sessionId);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/invite/verify', (req, res) => {
  const limit = inviteLimiter.check(getClientKey(req, 'verify'));
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    return;
  }

  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    res.status(400).json({ error: 'Invite token is missing.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT t.id, t.expires_at, t.used_at, u.name, u.email, u.department, u.status
       FROM invite_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(hashToken(token)) as
    | {
        id: string;
        expires_at: string;
        used_at: string | null;
        name: string;
        email: string;
        department: string;
        status: string;
      }
    | undefined;

  if (!row || row.status === 'deleted') {
    res.status(404).json({ error: 'This invite link is invalid or has been revoked.' });
    return;
  }
  if (row.used_at) {
    res.status(410).json({ error: 'This invite link has already been used. Please sign in with your password.' });
    return;
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    res.status(410).json({ error: 'This invite link has expired. Ask Admin to generate a new invite link.' });
    return;
  }

  const event = getEventRow();
  res.json({
    valid: true,
    name: row.name,
    email: row.email,
    department: row.department,
    eventName: event.name,
  });
});

app.post('/api/auth/invite/accept', (req, res) => {
  if (!isOriginAllowed(req)) {
    res.status(403).json({ error: 'Request origin is not permitted.' });
    return;
  }

  const limit = inviteLimiter.check(getClientKey(req, 'accept'));
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    return;
  }

  const schema = z.object({
    token: z.string().min(10, 'Invalid invite token.'),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const tokenHash = hashToken(parsed.data.token.trim());
  const now = new Date().toISOString();

  const row = db
    .prepare(
      `SELECT t.id AS token_id, t.expires_at, t.used_at,
              u.id AS user_id, u.email, u.name, u.department, u.role, u.status, u.avoid_notes
       FROM invite_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_id: string;
        expires_at: string;
        used_at: string | null;
        user_id: string;
        email: string;
        name: string;
        department: string;
        role: 'admin' | 'participant';
        status: string;
        avoid_notes: string;
      }
    | undefined;

  if (!row || row.status === 'deleted') {
    res.status(404).json({ error: 'This invite link is invalid or has been revoked.' });
    return;
  }
  if (row.used_at) {
    res.status(410).json({ error: 'This invite link has already been used.' });
    return;
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    res.status(410).json({ error: 'This invite link has expired.' });
    return;
  }

  const tx = db.transaction(() => {
    const consume = db
      .prepare(`UPDATE invite_tokens SET used_at = ?, token_encrypted = NULL WHERE id = ? AND used_at IS NULL`)
      .run(now, row.token_id);
    if (consume.changes === 0) {
      throw new Error('ALREADY_USED');
    }
    db.prepare(
      `UPDATE users SET password_hash = ?, status = 'joined', joined_at = COALESCE(joined_at, ?) WHERE id = ?`
    ).run(hashPassword(parsed.data.password), now, row.user_id);
    writeAuditLog(
      db,
      { id: row.user_id, name: row.role === 'admin' ? 'Admin' : row.name },
      'participant_joined',
      `${row.name} (${row.email}) accepted their invite and joined.`
    );
  });

  try {
    tx();
  } catch {
    res.status(410).json({ error: 'This invite link has already been used.' });
    return;
  }

  const { csrfToken } = createSession(req, res, row.user_id);
  res.json({
    user: {
      id: row.user_id,
      email: row.email,
      name: row.role === 'admin' ? 'Admin' : row.name,
      department: row.role === 'admin' ? 'IT LODHA' : row.department,
      role: row.role,
      status: 'joined',
      avoidNotes: row.avoid_notes,
    },
    csrfToken,
  });
});

// SSO OAuth 2.0 routes (Google / Microsoft)
app.get('/api/auth/sso/:provider', (req, res) => {
  const provider = req.params.provider as SsoProvider;
  if (provider !== 'google' && provider !== 'microsoft') {
    res.status(404).json({ error: 'Unsupported SSO provider.' });
    return;
  }
  const enabled = provider === 'google' ? isGoogleSsoEnabled() : isMicrosoftSsoEnabled();
  if (!enabled) {
    res.redirect(`/?ssoError=${encodeURIComponent(`${provider} SSO is not configured on this server.`)}`);
    return;
  }
  const state = createOauthState(db, provider);
  const redirectUri = `${getAppBaseUrl(req)}/api/auth/sso/${provider}/callback`;
  res.redirect(buildSsoAuthorizeUrl(provider, redirectUri, state));
});

app.get('/api/auth/sso/:provider/callback', async (req, res) => {
  const provider = req.params.provider as SsoProvider;
  if (provider !== 'google' && provider !== 'microsoft') {
    res.status(404).json({ error: 'Unsupported SSO provider.' });
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state || !consumeOauthState(db, provider, state)) {
    res.redirect(`/?ssoError=${encodeURIComponent('SSO verification failed or expired. Please try again.')}`);
    return;
  }

  try {
    const redirectUri = `${getAppBaseUrl(req)}/api/auth/sso/${provider}/callback`;
    const profile = await exchangeSsoCodeForProfile(provider, code, redirectUri);

    const user = db
      .prepare(`SELECT id, name, role, status FROM users WHERE LOWER(email) = LOWER(?)`)
      .get(profile.email) as { id: string; name: string; role: 'admin' | 'participant'; status: string } | undefined;

    if (!user || user.status === 'deleted') {
      res.redirect(
        `/?ssoError=${encodeURIComponent('This email is not on the invited list. Contact Admin for an invite.')}`
      );
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users SET sso_provider = ?, sso_subject = ?, status = 'joined', joined_at = COALESCE(joined_at, ?) WHERE id = ?`
    ).run(profile.provider, profile.subject, now, user.id);

    const actorLabel = user.role === 'admin' ? 'Admin' : user.name;
    writeAuditLog(
      db,
      { id: user.id, name: actorLabel },
      'sso_sign_in',
      `${actorLabel} signed in via ${provider === 'google' ? 'Google' : 'Microsoft'} SSO.`
    );

    createSession(req, res, user.id);
    res.redirect('/');
  } catch (err) {
    console.error('[sso] callback error:', err instanceof Error ? err.message : 'unknown');
    res.redirect(`/?ssoError=${encodeURIComponent('Could not complete SSO sign-in. Please try again.')}`);
  }
});

// =========================================================================
// Admin API (strictly protected; NEVER reads or exposes `assignments` table)
// =========================================================================

app.get('/api/admin/dashboard', requireAuth, requireAdmin, (_req, res) => {
  const event = getEventRow();
  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS invited_count,
         SUM(CASE WHEN status = 'joined' THEN 1 ELSE 0 END) AS joined_count,
         SUM(CASE WHEN EXISTS (SELECT 1 FROM wishlist_items w WHERE w.user_id = users.id) THEN 1 ELSE 0 END) AS wishlist_count
       FROM users
       WHERE role = 'participant' AND status != 'deleted'`
    )
    .get() as { invited_count: number; joined_count: number | null; wishlist_count: number | null };

  res.json({
    event,
    stats: {
      invitedCount: counts.invited_count ?? 0,
      joinedCount: counts.joined_count ?? 0,
      wishlistSubmittedCount: counts.wishlist_count ?? 0,
    },
  });
});

app.put('/api/admin/event', requireAuth, requireAdmin, (req, res) => {
  const schema = z
    .object({
      name: z.string().trim().min(2).max(120),
      budgetMin: z.coerce.number().int().min(0).max(100000),
      budgetMax: z.coerce.number().int().min(0).max(100000),
      currency: z.string().trim().min(3).max(5).transform((v) => v.toUpperCase()),
      exchangeDate: z.string().trim().min(4).max(30),
      wishlistDeadline: z.string().trim().min(4).max(30),
      rules: z.string().max(2000).default(''),
      isLocked: z.boolean().optional(),
    })
    .refine((d) => d.budgetMax >= d.budgetMin, {
      message: 'Maximum budget must be greater than or equal to minimum budget.',
    });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const existing = db
    .prepare(`SELECT is_locked FROM events WHERE id = ?`)
    .get(DEFAULT_EVENT_ID) as { is_locked: number } | undefined;
  const data = parsed.data;
  const now = new Date().toISOString();
  const prevLocked = Boolean(existing?.is_locked);
  const nextLocked = data.isLocked !== undefined ? data.isLocked : prevLocked;

  db.prepare(
    `INSERT INTO events (id, name, budget_min, budget_max, currency, exchange_date, wishlist_deadline, rules, is_locked, draw_completed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       budget_min = excluded.budget_min,
       budget_max = excluded.budget_max,
       currency = excluded.currency,
       exchange_date = excluded.exchange_date,
       wishlist_deadline = excluded.wishlist_deadline,
       rules = excluded.rules,
       is_locked = excluded.is_locked,
       updated_at = excluded.updated_at`
  ).run(
    DEFAULT_EVENT_ID,
    data.name,
    data.budgetMin,
    data.budgetMax,
    data.currency,
    data.exchangeDate,
    data.wishlistDeadline,
    data.rules,
    nextLocked ? 1 : 0,
    now
  );

  const summaryParts = ['Updated event details'];
  if (nextLocked !== prevLocked) {
    summaryParts.push(nextLocked ? 'locked event' : 'unlocked event');
  }
  writeAuditLog(
    db,
    { id: req.auth!.user.id, name: 'Admin' },
    'event_updated',
    `${summaryParts.join(', ')}.`
  );

  res.json({ event: getEventRow() });
});

app.get('/api/admin/participants', requireAuth, requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.department, u.role, u.status, u.invited_at, u.joined_at,
              (SELECT COUNT(*) FROM wishlist_items w WHERE w.user_id = u.id) AS wishlist_count
       FROM users u
       WHERE u.role = 'participant' AND u.status != 'deleted'
       ORDER BY u.name ASC`
    )
    .all() as Array<{
    id: string;
    email: string;
    name: string;
    department: string;
    role: 'participant';
    status: 'invited' | 'joined' | 'deleted';
    invited_at: string;
    joined_at: string | null;
    wishlist_count: number;
  }>;

  res.json({
    participants: rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      department: r.department,
      role: r.role,
      status: r.status,
      invitedAt: r.invited_at,
      joinedAt: r.joined_at,
      wishlistCount: r.wishlist_count,
      hasWishlist: r.wishlist_count > 0,
    })),
  });
});

app.post('/api/admin/participants', requireAuth, requireAdmin, (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(1, 'Name is required.').max(120),
    email: z.string().trim().email('Valid work email is required.').max(200),
    department: z.string().trim().max(100).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const existing = db
    .prepare(`SELECT id, status FROM users WHERE LOWER(email) = LOWER(?)`)
    .get(email) as { id: string; status: string } | undefined;

  if (existing && existing.status !== 'deleted') {
    res.status(409).json({ error: 'A participant with that email already exists.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, name, department, role, password_hash, status, avoid_notes, invited_at)
     VALUES (?, ?, ?, ?, 'participant', NULL, 'invited', '', ?)`
  ).run(id, email, parsed.data.name, parsed.data.department, now);

  const invite = issueInviteForUser(req, id);

  writeAuditLog(
    db,
    { id: req.auth!.user.id, name: 'Admin' },
    'participant_added',
    `Added ${parsed.data.name} (${email}) and generated a single-use invite link.`
  );

  res.status(201).json({
    participant: {
      id,
      email,
      name: parsed.data.name,
      department: parsed.data.department,
      role: 'participant',
      status: 'invited',
      invitedAt: now,
      joinedAt: null,
      wishlistCount: 0,
      hasWishlist: false,
    },
    invite: {
      userId: id,
      name: parsed.data.name,
      email,
      department: parsed.data.department,
      status: 'invited',
      inviteLinkPath: invite.inviteLinkPath,
      inviteUrl: invite.inviteUrl,
      expiresAt: invite.expiresAt,
      isExpired: false,
    },
  });
});

app.post('/api/admin/participants/import-csv', requireAuth, requireAdmin, (req, res) => {
  const schema = z.object({
    csv: z.string().min(1, 'CSV content is empty.').max(250_000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const { rows, errors } = parseParticipantsCsv(parsed.data.csv);
  if (rows.length === 0) {
    res.status(400).json({ error: errors[0] || 'No valid participants found in CSV.', errors });
    return;
  }

  const now = new Date().toISOString();
  let added = 0;
  let skipped = 0;

  for (const row of rows) {
    const existing = db
      .prepare(`SELECT id, status FROM users WHERE LOWER(email) = LOWER(?)`)
      .get(row.email) as { id: string; status: string } | undefined;

    if (existing && existing.status !== 'deleted') {
      skipped++;
      continue;
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO users (id, email, name, department, role, password_hash, status, avoid_notes, invited_at)
       VALUES (?, ?, ?, ?, 'participant', NULL, 'invited', '', ?)`
    ).run(id, row.email, row.name, row.department, now);

    issueInviteForUser(req, id);
    added++;
  }

  writeAuditLog(
    db,
    { id: req.auth!.user.id, name: 'Admin' },
    'participants_csv_imported',
    `Imported ${added} participant(s) from CSV (${skipped} duplicate(s) skipped) and generated invite links.`
  );

  res.status(201).json({ added, skipped, errors });
});

app.get('/api/admin/invites', requireAuth, requireAdmin, (req, res) => {
  res.json({
    invites: getAllAdminInvites(req),
    appBaseUrl: getAppBaseUrl(req),
  });
});

app.post('/api/admin/invites/generate-all', requireAuth, requireAdmin, (req, res) => {
  const schema = z.object({
    force: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body ?? {});
  const force = parsed.success ? parsed.data.force : false;

  const pendingUsers = db
    .prepare(
      `SELECT id FROM users
       WHERE role = 'participant' AND status = 'invited'
       ORDER BY name ASC`
    )
    .all() as Array<{ id: string }>;

  let generatedCount = 0;
  for (const u of pendingUsers) {
    if (!force) {
      const existing = db
        .prepare(
          `SELECT token_encrypted, expires_at FROM invite_tokens
           WHERE user_id = ? AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(u.id) as { token_encrypted: string | null; expires_at: string } | undefined;
      const isValid =
        existing?.token_encrypted &&
        new Date(existing.expires_at).getTime() > Date.now() &&
        Boolean(decryptInviteToken(existing.token_encrypted));
      if (isValid) continue;
    }
    issueInviteForUser(req, u.id);
    generatedCount++;
  }

  if (generatedCount > 0) {
    writeAuditLog(
      db,
      { id: req.auth!.user.id, name: 'Admin' },
      'invite_links_generated',
      `Generated ${generatedCount} fresh single-use invite link(s).`
    );
  }

  res.json({
    generatedCount,
    invites: getAllAdminInvites(req),
    appBaseUrl: getAppBaseUrl(req),
  });
});

app.post('/api/admin/participants/:id/regenerate-invite', requireAuth, requireAdmin, (req, res) => {
  const user = db
    .prepare(`SELECT id, name, email, department, status FROM users WHERE id = ? AND role = 'participant' AND status != 'deleted'`)
    .get(req.params.id) as
    | { id: string; name: string; email: string; department: string; status: 'invited' | 'joined' }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Participant not found.' });
    return;
  }

  const invite = issueInviteForUser(req, user.id);

  writeAuditLog(
    db,
    { id: req.auth!.user.id, name: 'Admin' },
    'invite_link_regenerated',
    `Generated a fresh single-use invite link for ${user.name} (${user.email}).`
  );

  res.json({
    invite: {
      userId: user.id,
      name: user.name,
      email: user.email,
      department: user.department,
      status: user.status,
      inviteLinkPath: invite.inviteLinkPath,
      inviteUrl: invite.inviteUrl,
      expiresAt: invite.expiresAt,
      isExpired: false,
    },
  });
});

app.delete('/api/admin/participants/:id', requireAuth, requireAdmin, (req, res) => {
  const event = getEventRow();
  if (event.isLocked) {
    res.status(409).json({ error: 'Cannot remove participants while the event is locked.' });
    return;
  }

  const user = db
    .prepare(`SELECT id, name, email FROM users WHERE id = ? AND role = 'participant' AND status != 'deleted'`)
    .get(req.params.id) as { id: string; name: string; email: string } | undefined;

  if (!user) {
    res.status(404).json({ error: 'Participant not found.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM users WHERE id = ?`).run(user.id);
    // Clear fixed pair if the removed participant was part of it
    db.prepare(
      `UPDATE events
       SET fixed_pair_a_id = NULL, fixed_pair_b_id = NULL, updated_at = ?
       WHERE id = ? AND (fixed_pair_a_id = ? OR fixed_pair_b_id = ?)`
    ).run(new Date().toISOString(), DEFAULT_EVENT_ID, user.id, user.id);
    if (event.drawCompletedAt) {
      db.prepare(`DELETE FROM assignments WHERE event_id = ?`).run(DEFAULT_EVENT_ID);
      db.prepare(`UPDATE events SET draw_completed_at = NULL, updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        DEFAULT_EVENT_ID
      );
    }
    writeAuditLog(
      db,
      { id: req.auth!.user.id, name: 'Admin' },
      'participant_removed',
      `Removed participant ${user.name} (${user.email})${event.drawCompletedAt ? ' and cleared the previous draw' : ''}.`
    );
  });

  tx();
  res.json({ ok: true, drawCleared: Boolean(event.drawCompletedAt) });
});

app.get('/api/admin/draw/status', requireAuth, requireAdmin, (_req, res) => {
  const event = getEventRow();
  const ids = getParticipantIds();
  const fixedPair = getFixedPair();
  const check = diagnoseDrawFeasibility(ids, fixedPair);
  const remainingCount = fixedPair ? Math.max(0, ids.length - 2) : ids.length;

  res.json({
    feasible: check.feasible,
    code: check.code,
    reason: check.reason,
    participantCount: ids.length,
    remainingCount,
    fixedPair: fixedPair ? { aId: fixedPair[0], bId: fixedPair[1] } : null,
    isLocked: event.isLocked,
    drawCompletedAt: event.drawCompletedAt,
  });
});

app.put('/api/admin/draw/fixed-pair', requireAuth, requireAdmin, (req, res) => {
  const event = getEventRow();
  if (event.isLocked) {
    res.status(409).json({ error: 'The event is locked. Unlock the event before changing the fixed pair.' });
    return;
  }

  const schema = z.object({
    aId: z.string().trim().min(1).nullable(),
    bId: z.string().trim().min(1).nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const { aId, bId } = parsed.data;
  const now = new Date().toISOString();

  // Clearing the fixed pair
  if (!aId && !bId) {
    db.prepare(
      `UPDATE events SET fixed_pair_a_id = NULL, fixed_pair_b_id = NULL, updated_at = ? WHERE id = ?`
    ).run(now, DEFAULT_EVENT_ID);
    writeAuditLog(
      db,
      { id: req.auth!.user.id, name: 'Admin' },
      'fixed_pair_cleared',
      'Cleared the fixed pair setting.'
    );
    res.json({ fixedPair: null });
    return;
  }

  if (!aId || !bId) {
    res.status(400).json({ error: 'Please select two participants, or clear both to remove the fixed pair.' });
    return;
  }

  if (aId === bId) {
    res.status(400).json({ error: 'Please choose two different participants for the fixed pair.' });
    return;
  }

  const userA = db
    .prepare(`SELECT id FROM users WHERE id = ? AND role = 'participant' AND status != 'deleted'`)
    .get(aId) as { id: string } | undefined;
  const userB = db
    .prepare(`SELECT id FROM users WHERE id = ? AND role = 'participant' AND status != 'deleted'`)
    .get(bId) as { id: string } | undefined;

  if (!userA || !userB) {
    res.status(404).json({ error: 'Selected participants were not found in the active roster.' });
    return;
  }

  db.prepare(
    `UPDATE events SET fixed_pair_a_id = ?, fixed_pair_b_id = ?, updated_at = ? WHERE id = ?`
  ).run(aId, bId, now, DEFAULT_EVENT_ID);

  writeAuditLog(
    db,
    { id: req.auth!.user.id, name: 'Admin' },
    'fixed_pair_updated',
    'Updated the fixed pair setting.'
  );

  res.json({ fixedPair: { aId, bId } });
});

app.post('/api/admin/draw/run', requireAuth, requireAdmin, (req, res) => {
  const event = getEventRow();
  if (event.isLocked) {
    res.status(409).json({ error: 'The event is locked. Unlock the event before running or redoing the draw.' });
    return;
  }

  const isRedo = Boolean(event.drawCompletedAt);
  const ids = getParticipantIds();
  const fixedPair = getFixedPair();

  let result;
  try {
    result = generateSecretSantaDraw({ participantIds: ids, fixedPair });
  } catch (err) {
    if (err instanceof DrawError) {
      res.status(422).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const completedAt = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM assignments WHERE event_id = ?`).run(DEFAULT_EVENT_ID);
    const insertAssignment = db.prepare(
      `INSERT INTO assignments (id, event_id, giver_id, receiver_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const pair of result.assignments) {
      insertAssignment.run(
        crypto.randomUUID(),
        DEFAULT_EVENT_ID,
        pair.giverId,
        pair.receiverId,
        completedAt
      );
    }
    db.prepare(`UPDATE events SET draw_completed_at = ?, updated_at = ? WHERE id = ?`).run(
      completedAt,
      completedAt,
      DEFAULT_EVENT_ID
    );
    writeAuditLog(
      db,
      { id: req.auth!.user.id, name: 'Admin' },
      isRedo ? 'draw_redone' : 'draw_completed',
      `${isRedo ? 'Redid' : 'Completed'} Secret Santa draw for ${ids.length} participants (${fixedPair ? 'fixed pair + single loop' : 'single loop, no mutual pairs'}).`
    );
  });

  tx();

  // Strictly never return assignments to Admin
  res.json({
    completed: true,
    drawCompletedAt: completedAt,
  });
});


app.get('/api/admin/audit-logs', requireAuth, requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, actor_name, action, summary, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT 200`
    )
    .all() as Array<{
    id: string;
    actor_name: string;
    action: string;
    summary: string;
    created_at: string;
  }>;

  res.json({
    logs: rows.map((r) => ({
      id: r.id,
      actorName: r.actor_name,
      action: r.action,
      summary: r.summary,
      createdAt: r.created_at,
    })),
  });
});


// =========================================================================
// Participant API (strictly scoped to authenticated user & their OWN recipient)
// =========================================================================

app.get('/api/participant/wishlist', requireAuth, (req, res) => {
  const items = db
    .prepare(
      `SELECT id, title, url, notes, priority, created_at, updated_at
       FROM wishlist_items WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(req.auth!.user.id) as Array<{
    id: string;
    title: string;
    url: string | null;
    notes: string;
    priority: 'high' | 'medium' | 'low';
    created_at: string;
    updated_at: string;
  }>;

  const user = db
    .prepare(`SELECT avoid_notes FROM users WHERE id = ?`)
    .get(req.auth!.user.id) as { avoid_notes: string };

  res.json({
    avoidNotes: user?.avoid_notes ?? '',
    items: items.map((i) => ({
      id: i.id,
      title: i.title,
      url: i.url,
      notes: i.notes,
      priority: i.priority,
      createdAt: i.created_at,
      updatedAt: i.updated_at,
    })),
  });
});

app.put('/api/participant/avoid-notes', requireAuth, (req, res) => {
  const schema = z.object({
    avoidNotes: z.string().trim().max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  db.prepare(`UPDATE users SET avoid_notes = ? WHERE id = ?`).run(
    parsed.data.avoidNotes,
    req.auth!.user.id
  );
  res.json({ avoidNotes: parsed.data.avoidNotes });
});

app.post('/api/participant/wishlist', requireAuth, (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1, 'Item title is required.').max(140),
    url: z.string().trim().max(500).optional().nullable(),
    notes: z.string().trim().max(600).optional().default(''),
    priority: z.enum(['high', 'medium', 'low']).default('medium'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  let cleanUrl: string | null = null;
  if (parsed.data.url && parsed.data.url.trim().length > 0) {
    cleanUrl = sanitizeExternalUrl(parsed.data.url);
    if (!cleanUrl) {
      res.status(400).json({ error: 'Optional link must be a valid http:// or https:// URL.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO wishlist_items (id, user_id, title, url, notes, priority, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.auth!.user.id, parsed.data.title, cleanUrl, parsed.data.notes, parsed.data.priority, now, now);

  res.status(201).json({
    item: {
      id,
      title: parsed.data.title,
      url: cleanUrl,
      notes: parsed.data.notes,
      priority: parsed.data.priority,
      createdAt: now,
      updatedAt: now,
    },
  });
});

app.put('/api/participant/wishlist/:id', requireAuth, (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1, 'Item title is required.').max(140),
    url: z.string().trim().max(500).optional().nullable(),
    notes: z.string().trim().max(600).optional().default(''),
    priority: z.enum(['high', 'medium', 'low']).default('medium'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  let cleanUrl: string | null = null;
  if (parsed.data.url && parsed.data.url.trim().length > 0) {
    cleanUrl = sanitizeExternalUrl(parsed.data.url);
    if (!cleanUrl) {
      res.status(400).json({ error: 'Optional link must be a valid http:// or https:// URL.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE wishlist_items
       SET title = ?, url = ?, notes = ?, priority = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(parsed.data.title, cleanUrl, parsed.data.notes, parsed.data.priority, now, req.params.id, req.auth!.user.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Wishlist item not found.' });
    return;
  }

  res.json({
    item: {
      id: req.params.id,
      title: parsed.data.title,
      url: cleanUrl,
      notes: parsed.data.notes,
      priority: parsed.data.priority,
      updatedAt: now,
    },
  });
});

app.delete('/api/participant/wishlist/:id', requireAuth, (req, res) => {
  const result = db
    .prepare(`DELETE FROM wishlist_items WHERE id = ? AND user_id = ?`)
    .run(req.params.id, req.auth!.user.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Wishlist item not found.' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/participant/match', requireAuth, (req, res) => {
  const event = getEventRow();
  if (!event.drawCompletedAt) {
    res.json({ hasDrawRun: false });
    return;
  }

  const assignment = db
    .prepare(
      `SELECT u.id, u.name, u.department, u.avoid_notes, u.status
       FROM assignments a
       JOIN users u ON u.id = a.receiver_id
       WHERE a.event_id = ? AND a.giver_id = ?`
    )
    .get(DEFAULT_EVENT_ID, req.auth!.user.id) as
    | { id: string; name: string; department: string; avoid_notes: string; status: 'invited' | 'joined' | 'deleted' }
    | undefined;

  if (!assignment) {
    res.json({ hasDrawRun: false });
    return;
  }

  const wishlist = db
    .prepare(
      `SELECT id, title, url, notes, priority, created_at, updated_at
       FROM wishlist_items WHERE user_id = ?
       ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, created_at ASC`
    )
    .all(assignment.id) as Array<{
    id: string;
    title: string;
    url: string | null;
    notes: string;
    priority: 'high' | 'medium' | 'low';
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    hasDrawRun: true,
    recipient: {
      name: assignment.name,
      department: assignment.department,
      avoidNotes: assignment.avoid_notes,
      status: assignment.status,
      wishlist: wishlist.map((i) => ({
        id: i.id,
        title: i.title,
        url: sanitizeExternalUrl(i.url),
        notes: i.notes,
        priority: i.priority,
        createdAt: i.created_at,
        updatedAt: i.updated_at,
      })),
    },
  });
});

app.get('/api/participant/messages', requireAuth, (req, res) => {
  const event = getEventRow();
  if (!event.drawCompletedAt) {
    res.json({
      hasDrawRun: false,
      recipientName: null,
      toRecipient: [],
      hasIncomingSanta: false,
      fromMySanta: [],
    });
    return;
  }

  const giverAssignment = db
    .prepare(
      `SELECT a.id AS assignment_id, u.name AS recipient_name
       FROM assignments a
       JOIN users u ON u.id = a.receiver_id
       WHERE a.event_id = ? AND a.giver_id = ?`
    )
    .get(DEFAULT_EVENT_ID, req.auth!.user.id) as
    | { assignment_id: string; recipient_name: string }
    | undefined;

  const toRecipient = giverAssignment
    ? (db
        .prepare(
          `SELECT id, sender_role, body, created_at FROM messages
           WHERE assignment_id = ? ORDER BY created_at ASC`
        )
        .all(giverAssignment.assignment_id) as Array<{
        id: string;
        sender_role: 'giver' | 'recipient';
        body: string;
        created_at: string;
      }>)
    : [];

  const receiverAssignment = db
    .prepare(`SELECT id AS assignment_id FROM assignments WHERE event_id = ? AND receiver_id = ?`)
    .get(DEFAULT_EVENT_ID, req.auth!.user.id) as { assignment_id: string } | undefined;

  const fromMySanta = receiverAssignment
    ? (db
        .prepare(
          `SELECT id, sender_role, body, created_at FROM messages
           WHERE assignment_id = ? ORDER BY created_at ASC`
        )
        .all(receiverAssignment.assignment_id) as Array<{
        id: string;
        sender_role: 'giver' | 'recipient';
        body: string;
        created_at: string;
      }>)
    : [];

  res.json({
    hasDrawRun: true,
    recipientName: giverAssignment?.recipient_name ?? null,
    toRecipient: toRecipient.map((m) => ({
      id: m.id,
      senderRole: m.sender_role,
      body: m.body,
      createdAt: m.created_at,
    })),
    hasIncomingSanta: Boolean(receiverAssignment),
    fromMySanta: fromMySanta.map((m) => ({
      id: m.id,
      senderRole: m.sender_role,
      body: m.body,
      createdAt: m.created_at,
    })),
  });
});

app.post('/api/participant/messages/to-recipient', requireAuth, (req, res) => {
  const schema = z.object({
    body: z.string().trim().min(1, 'Message cannot be empty.').max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const assignment = db
    .prepare(`SELECT id FROM assignments WHERE event_id = ? AND giver_id = ?`)
    .get(DEFAULT_EVENT_ID, req.auth!.user.id) as { id: string } | undefined;

  if (!assignment) {
    res.status(409).json({ error: 'The draw has not assigned you a recipient yet.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO messages (id, assignment_id, sender_role, body, created_at) VALUES (?, ?, 'giver', ?, ?)`
  ).run(id, assignment.id, parsed.data.body, now);

  res.status(201).json({
    message: { id, senderRole: 'giver', body: parsed.data.body, createdAt: now },
  });
});

app.post('/api/participant/messages/reply', requireAuth, (req, res) => {
  const schema = z.object({
    body: z.string().trim().min(1, 'Reply cannot be empty.').max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstZodError(parsed.error.issues) });
    return;
  }

  const assignment = db
    .prepare(`SELECT id FROM assignments WHERE event_id = ? AND receiver_id = ?`)
    .get(DEFAULT_EVENT_ID, req.auth!.user.id) as { id: string } | undefined;

  if (!assignment) {
    res.status(409).json({ error: 'No anonymous question thread is active yet.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO messages (id, assignment_id, sender_role, body, created_at) VALUES (?, ?, 'recipient', ?, ?)`
  ).run(id, assignment.id, parsed.data.body, now);

  res.status(201).json({
    message: { id, senderRole: 'recipient', body: parsed.data.body, createdAt: now },
  });
});

app.delete('/api/participant/me', requireAuth, (req, res) => {
  if (req.auth!.user.role === 'admin') {
    res.status(400).json({ error: 'Admin accounts cannot be self-deleted here.' });
    return;
  }

  const userId = req.auth!.user.id;
  const userName = req.auth!.user.name;
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM wishlist_items WHERE user_id = ?`).run(userId);
    db.prepare(`DELETE FROM invite_tokens WHERE user_id = ?`).run(userId);
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);

    db.prepare(
      `UPDATE messages SET body = '[Message deleted by participant]'
       WHERE assignment_id IN (SELECT id FROM assignments WHERE giver_id = ?) AND sender_role = 'giver'`
    ).run(userId);
    db.prepare(
      `UPDATE messages SET body = '[Message deleted by participant]'
       WHERE assignment_id IN (SELECT id FROM assignments WHERE receiver_id = ?) AND sender_role = 'recipient'`
    ).run(userId);

    db.prepare(
      `UPDATE users
       SET name = 'Deleted Participant',
           email = ?,
           department = '',
           password_hash = NULL,
           sso_provider = NULL,
           sso_subject = NULL,
           avoid_notes = '',
           status = 'deleted',
           deleted_at = ?
       WHERE id = ?`
    ).run(`deleted-${userId}@removed.local`, now, userId);

    db.prepare(
      `UPDATE events
       SET fixed_pair_a_id = NULL, fixed_pair_b_id = NULL, updated_at = ?
       WHERE id = ? AND (fixed_pair_a_id = ? OR fixed_pair_b_id = ?)`
    ).run(now, DEFAULT_EVENT_ID, userId, userId);

    writeAuditLog(
      db,
      { id: null, name: userName },
      'participant_data_deleted',
      'Participant requested personal data deletion and anonymization.'
    );
  });

  tx();
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[server] unhandled error:', err instanceof Error ? err.message : 'unknown');
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

async function start(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`IT LODHA Secret Santa server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    // Force exit if connections hang
    setTimeout(() => {
      closeDb();
      process.exit(0);
    }, 3000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  closeDb();
  process.exit(1);
});
