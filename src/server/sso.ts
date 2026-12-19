import type Database from 'better-sqlite3';
import { generateOpaqueToken, hashToken } from './security.ts';

export type SsoProvider = 'google' | 'microsoft';

export function isGoogleSsoEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function isMicrosoftSsoEnabled(): boolean {
  return Boolean(
    process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim()
  );
}

export function createOauthState(db: Database.Database, provider: SsoProvider): string {
  const rawState = generateOpaqueToken(24);
  const now = new Date();
  const expires = new Date(now.getTime() + 10 * 60 * 1000);
  db.prepare(`DELETE FROM oauth_states WHERE expires_at < ?`).run(now.toISOString());
  db.prepare(
    `INSERT INTO oauth_states (state_hash, provider, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(hashToken(rawState), provider, expires.toISOString(), now.toISOString());
  return rawState;
}

export function consumeOauthState(db: Database.Database, provider: SsoProvider, rawState: string): boolean {
  const stateHash = hashToken(rawState);
  const row = db
    .prepare(`SELECT provider, expires_at FROM oauth_states WHERE state_hash = ?`)
    .get(stateHash) as { provider: string; expires_at: string } | undefined;

  if (!row) return false;
  db.prepare(`DELETE FROM oauth_states WHERE state_hash = ?`).run(stateHash);

  if (row.provider !== provider) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  return true;
}

export function buildSsoAuthorizeUrl(
  provider: SsoProvider,
  redirectUri: string,
  state: string
): string {
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  const tenant = process.env.MICROSOFT_TENANT_ID?.trim() || 'common';
  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID!.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile User.Read',
    state,
    prompt: 'select_account',
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${params.toString()}`;
}

export interface VerifiedSsoProfile {
  email: string;
  subject: string;
  provider: SsoProvider;
}

export async function exchangeSsoCodeForProfile(
  provider: SsoProvider,
  code: string,
  redirectUri: string
): Promise<VerifiedSsoProfile> {
  if (provider === 'google') {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      throw new Error('Failed to exchange Google authorization code.');
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      throw new Error('Google token response did not include an access token.');
    }
    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!profileRes.ok) {
      throw new Error('Failed to fetch Google user profile.');
    }
    const profile = (await profileRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
    };
    if (!profile.email || !profile.sub || profile.email_verified === false) {
      throw new Error('Google account must have a verified email address.');
    }
    return {
      email: profile.email.toLowerCase(),
      subject: profile.sub,
      provider: 'google',
    };
  }

  const tenant = process.env.MICROSOFT_TENANT_ID?.trim() || 'common';
  const tokenRes = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.MICROSOFT_CLIENT_ID!.trim(),
        client_secret: process.env.MICROSOFT_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        scope: 'openid email profile User.Read',
      }),
    }
  );
  if (!tokenRes.ok) {
    throw new Error('Failed to exchange Microsoft authorization code.');
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Microsoft token response did not include an access token.');
  }
  const profileRes = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!profileRes.ok) {
    throw new Error('Failed to fetch Microsoft user profile.');
  }
  const profile = (await profileRes.json()) as {
    id?: string;
    mail?: string;
    userPrincipalName?: string;
  };
  const email = (profile.mail || profile.userPrincipalName || '').toLowerCase();
  if (!email || !profile.id) {
    throw new Error('Microsoft account did not provide an email address.');
  }
  return {
    email,
    subject: profile.id,
    provider: 'microsoft',
  };
}
