# IT LODHA Secret Santa

A private, invite-only Secret Santa web application for IT LODHA with a blind Admin portal, a festive Participant portal, server-side SQLite persistence, and anonymous Q&A messaging.

## Key Features

- **Invite-only authentication**: No public sign-up. Admin adds participants manually or via CSV upload. Each participant gets a personal, single-use invite link (valid for 14 days) to set their password (bcrypt-hashed), or signs in via Google Workspace / Microsoft Entra ID SSO when configured.
- **Blind Admin portal**: Manage event details (name, budget range, currency, wishlist deadline, exchange date, guidelines), participant roster, shareable group-chat messages (invite links, wishlist reminder, gift exchange reminder, and draw announcement), fixed pair setting, draw execution, lock state, and audit log. Admin is never shown who drew whom, and no personal name is attached to the Admin account.
- **Server-side draw engine**:
  - Uses a cryptographically secure random generator (`crypto.randomInt`).
  - Supports an optional **Fixed pair** (A and B give to each other, with the remaining participants shuffled in one random loop and at least 3 participants remaining outside the pair).
  - When no fixed pair is set, shuffles everyone into a single random loop with zero mutual pairs (requires at least 3 participants).
  - Guarantees every participant gives to one colleague and receives from one colleague with zero self-assignments.
- **Festive Participant portal**: Countdown to the gift exchange date, wishlist management (title, optional link, notes, priority) and "things I'd rather not receive" field, an interactive gold gift-box unwrap reveal with confetti burst (respects reduced motion settings), anonymous Q&A messaging, and one-click data deletion after the event.

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy the example environment file and adjust values as needed:
   ```bash
   cp .env.example .env
   ```
3. Run unit tests:
   ```bash
   npm test
   ```
4. Start the full-stack server (Express + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
5. Build for production:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

## Seed Data

On first boot, the app creates `./data/hearth-exchange.db` with:
- **Admin**: `admin@itlodha.example` (displayed simply as **Admin**)
  - If `SEED_ADMIN_PASSWORD` is set in `.env`, that password is applied automatically.
  - If `SEED_ADMIN_PASSWORD` is unset, the login screen offers a one-time **First-time setup** form to claim the Admin password securely. Once claimed, the setup route is permanently locked.
- **10 Sample Participants** across Engineering, Design, Product, Finance, and People & Workplace with sample wishlists.
- Pending single-use invite links are ready in the Admin portal's **Messages** tab to copy individually or all at once for pasting into WhatsApp, Teams, Slack, or any group chat.

## Environment Variables

| Variable | Description |
| --- | --- |
| `APP_URL` | Public base URL of the app (used for invite links and OAuth callback URLs). |
| `DATABASE_PATH` | Optional path to the SQLite database file (default: `./data/hearth-exchange.db`). |
| `SEED_ADMIN_PASSWORD` | Optional initial password for `admin@itlodha.example`. |
| `SESSION_SECRET` | Optional secret for signing OAuth state parameters and encrypting pending invite links. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google Workspace OAuth 2.0 credentials. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` | Optional Microsoft Entra ID (Azure AD) OAuth 2.0 credentials. |

## Configuring Company SSO

Only email addresses that already exist in the invited roster can sign in via SSO.

### Google Workspace
1. In Google Cloud Console, create an OAuth 2.0 Web Client.
2. Add the authorized redirect URI:
   ```
   <APP_URL>/api/auth/sso/google/callback
   ```
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.

### Microsoft Entra ID (Azure AD)
1. Register a web application in Microsoft Entra ID.
2. Add the redirect URI:
   ```
   <APP_URL>/api/auth/sso/microsoft/callback
   ```
3. Set `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, and `MICROSOFT_TENANT_ID` (your tenant ID or `common`) in `.env`.

## Security Notes

- Passwords are hashed with `bcryptjs`; invite and session tokens are stored only as SHA-256 hashes.
- Session cookies use `HttpOnly` (plus `Secure; SameSite=None; Partitioned` over HTTPS proxies).
- All state-changing requests enforce `Origin` validation and session-bound `X-CSRF-Token` verification.
- Login and invite verification endpoints are rate-limited.
- All SQL queries are parameterized with foreign keys enforced.
- Admin API routes never query or expose the `assignments` table.
- Wishlist links are validated to allow only `http://` and `https://` schemes.
