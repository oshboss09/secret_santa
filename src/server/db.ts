import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { generateOpaqueToken, hashPassword, hashToken } from './security.ts';
import { encryptInviteToken } from './inviteLinks.ts';
import { generateSecretSantaDraw, verifyDraw } from './draw.ts';

export const DEFAULT_EVENT_ID = 'default-event';
export const SEED_ADMIN_EMAIL = 'admin';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), 'data', 'hearth-exchange.db');
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  // Use classic atomic rollback journal with FULL sync so every commit is flushed
  // directly into the single .db file immediately (no uncheckpointed .db-wal files
  // that can be lost across container restarts or snapshots).
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');

  initSchema(db);
  seedDatabaseIfEmpty(db);
  migrateLegacyDataAndDraw(db);

  // If SEED_ADMIN_PASSWORD is set in env, ensure the admin password hash is initialized
  const envAdminPassword = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (envAdminPassword) {
    const admin = db
      .prepare(`SELECT id, password_hash FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as { id: string; password_hash: string | null } | undefined;
    if (admin && !admin.password_hash) {
      db.prepare(
        `UPDATE users SET password_hash = ?, status = 'joined', joined_at = COALESCE(joined_at, ?) WHERE id = ?`
      ).run(hashPassword(envAdminPassword), new Date().toISOString(), admin.id);
    }
  }

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } finally {
      dbInstance = null;
    }
  }
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      budget_min INTEGER NOT NULL DEFAULT 30,
      budget_max INTEGER NOT NULL DEFAULT 50,
      currency TEXT NOT NULL DEFAULT 'USD',
      exchange_date TEXT NOT NULL,
      wishlist_deadline TEXT NOT NULL,
      rules TEXT NOT NULL DEFAULT '',
      is_locked INTEGER NOT NULL DEFAULT 0,
      draw_completed_at TEXT,
      fixed_pair_a_id TEXT,
      fixed_pair_b_id TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('admin', 'participant')),
      password_hash TEXT,
      sso_provider TEXT,
      sso_subject TEXT,
      status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'joined', 'deleted')),
      avoid_notes TEXT NOT NULL DEFAULT '',
      invited_at TEXT NOT NULL,
      joined_at TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS invite_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_encrypted TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      csrf_token TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wishlist_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      notes TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Stored separately and NEVER queried by any admin UI or admin API endpoint
    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      giver_id TEXT NOT NULL,
      receiver_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (event_id, giver_id),
      UNIQUE (event_id, receiver_id),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (giver_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK (sender_role IN ('giver', 'recipient')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    DROP TABLE IF EXISTS email_outbox;
    DROP TABLE IF EXISTS exclusions;

    CREATE INDEX IF NOT EXISTS idx_wishlist_user ON wishlist_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_messages_assignment ON messages(assignment_id);
    CREATE INDEX IF NOT EXISTS idx_invite_user ON invite_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
}

function seedDatabaseIfEmpty(db: Database.Database): void {
  const existingEvent = db.prepare(`SELECT id FROM events WHERE id = ?`).get(DEFAULT_EVENT_ID);
  if (existingEvent) return;

  const now = new Date();
  const isoNow = now.toISOString();
  const exchangeDate = '2026-12-23';
  const wishlistDeadline = '2026-12-20';
  const tokenExpiry = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO events (id, name, budget_min, budget_max, currency, exchange_date, wishlist_deadline, rules, is_locked, draw_completed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`
    ).run(
      DEFAULT_EVENT_ID,
      'IT LODHA Secret Santa 2026',
      30,
      50,
      'USD',
      exchangeDate,
      wishlistDeadline,
      'Season’s greetings from IT LODHA! Please keep gifts within the $30–$50 range (excluding shipping). Drop off your wrapped gift at the lounge with only your recipient’s name on the tag. Gift receipts are appreciated for apparel.',
      isoNow
    );

    const adminId = crypto.randomUUID();
    const envAdminPassword = process.env.SEED_ADMIN_PASSWORD?.trim();
    db.prepare(
      `INSERT INTO users (id, email, name, department, role, password_hash, status, avoid_notes, invited_at, joined_at)
       VALUES (?, ?, 'Admin', 'IT LODHA', 'admin', ?, ?, '', ?, ?)`
    ).run(
      adminId,
      SEED_ADMIN_EMAIL,
      envAdminPassword ? hashPassword(envAdminPassword) : null,
      envAdminPassword ? 'joined' : 'invited',
      isoNow,
      envAdminPassword ? isoNow : null
    );

    const sampleParticipants: Array<{
      name: string;
      email: string;
      department: string;
      joined: boolean;
      avoid: string;
      items: Array<{ title: string; url: string | null; notes: string; priority: 'high' | 'medium' | 'low' }>;
    }> = [
      {
        name: 'Marcus Chen',
        email: 'marcus.chen@itlodha.example',
        department: 'Engineering',
        joined: true,
        avoid: 'No scented candles or hazelnut snacks (nut allergy).',
        items: [
          {
            title: 'Ceramic pour-over coffee dripper',
            url: 'https://www.hario-usa.com/collections/drippers',
            notes: 'Size 02 in matte black or off-white.',
            priority: 'high',
          },
          {
            title: 'Hardcover edition of "The Design of Everyday Things"',
            url: null,
            notes: 'Open to any classic industrial design book too.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Priya Nair',
        email: 'priya.nair@itlodha.example',
        department: 'Engineering',
        joined: true,
        avoid: 'No novelty mugs or desk trinkets.',
        items: [
          {
            title: 'Merino wool crew socks (2-pack)',
            url: null,
            notes: 'Women’s size M; charcoal, navy, or forest green.',
            priority: 'high',
          },
          {
            title: 'Loose-leaf oolong or jasmine tea tin',
            url: null,
            notes: 'Caffeine-friendly, lightly floral.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Hannah Alvarez',
        email: 'hannah.alvarez@itlodha.example',
        department: 'Design',
        joined: true,
        avoid: 'No fragrances or dairy chocolate.',
        items: [
          {
            title: 'Dotted A5 linen notebook',
            url: null,
            notes: 'Lay-flat binding preferred, muted neutral cover.',
            priority: 'high',
          },
          {
            title: 'Fine-liner technical pen set (0.3mm–0.5mm)',
            url: null,
            notes: 'Black archival ink.',
            priority: 'low',
          },
        ],
      },
      {
        name: 'David Okafor',
        email: 'david.okafor@itlodha.example',
        department: 'Product',
        joined: true,
        avoid: 'No alcohol or overly sweet treats.',
        items: [
          {
            title: 'Insulated stainless desk tumbler (12 oz)',
            url: null,
            notes: 'Slate gray or dark green; leakproof lid preferred.',
            priority: 'high',
          },
          {
            title: 'Espresso dark chocolate bar assortment',
            url: null,
            notes: '70%+ cacao.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Sofia Lindqvist',
        email: 'sofia.lindqvist@itlodha.example',
        department: 'Design',
        joined: true,
        avoid: 'No wool scarves (sensitive skin).',
        items: [
          {
            title: 'Brass or walnut desk phone stand',
            url: null,
            notes: 'Compact footprint, minimal finish.',
            priority: 'high',
          },
          {
            title: 'Cotton canvas tote with inner pocket',
            url: null,
            notes: 'Natural ecru or charcoal.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Jonas Weber',
        email: 'jonas.weber@itlodha.example',
        department: 'Finance',
        joined: true,
        avoid: 'No citrus-scented products or desk plants (low light at home).',
        items: [
          {
            title: 'Compact tabletop card game (e.g., Azul Mini or Scout)',
            url: null,
            notes: 'Great for 2–4 players.',
            priority: 'high',
          },
          {
            title: 'Specialty whole-bean filter roast',
            url: null,
            notes: 'Light-to-medium washed roast.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Amara Boateng',
        email: 'amara.boateng@itlodha.example',
        department: 'Product',
        joined: false,
        avoid: '',
        items: [],
      },
      {
        name: 'Liam Gallagher',
        email: 'liam.gallagher@itlodha.example',
        department: 'Engineering',
        joined: false,
        avoid: '',
        items: [],
      },
      {
        name: 'Mei-Ling Zhou',
        email: 'meiling.zhou@itlodha.example',
        department: 'Finance',
        joined: false,
        avoid: 'No peanuts or strong floral candles.',
        items: [
          {
            title: 'Desk wrist rest in walnut or soft felt',
            url: null,
            notes: 'For a 75% mechanical keyboard.',
            priority: 'medium',
          },
        ],
      },
      {
        name: 'Daniel Park',
        email: 'daniel.park@itlodha.example',
        department: 'People & Workplace',
        joined: false,
        avoid: '',
        items: [],
      },
    ];

    const insertUser = db.prepare(
      `INSERT INTO users (id, email, name, department, role, password_hash, status, avoid_notes, invited_at, joined_at)
       VALUES (?, ?, ?, ?, 'participant', NULL, ?, ?, ?, ?)`
    );
    const insertItem = db.prepare(
      `INSERT INTO wishlist_items (id, user_id, title, url, notes, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertInvite = db.prepare(
      `INSERT INTO invite_tokens (id, user_id, token_hash, token_encrypted, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`
    );

    for (const p of sampleParticipants) {
      const uid = crypto.randomUUID();
      insertUser.run(
        uid,
        p.email,
        p.name,
        p.department,
        p.joined ? 'joined' : 'invited',
        p.avoid,
        isoNow,
        p.joined ? isoNow : null
      );

      for (const item of p.items) {
        insertItem.run(
          crypto.randomUUID(),
          uid,
          item.title,
          item.url,
          item.notes,
          item.priority,
          isoNow,
          isoNow
        );
      }

      if (!p.joined) {
        const rawToken = generateOpaqueToken(24);
        insertInvite.run(
          crypto.randomUUID(),
          uid,
          hashToken(rawToken),
          encryptInviteToken(rawToken),
          tokenExpiry,
          isoNow
        );
      }
    }

    db.prepare(
      `INSERT INTO audit_logs (id, actor_user_id, actor_name, action, summary, created_at)
       VALUES (?, ?, 'Admin', 'event_created', 'Initialized IT LODHA Secret Santa 2026 with 10 sample participants.', ?)`
    ).run(crypto.randomUUID(), adminId, isoNow);
  });

  tx();
}

/**
 * Migrates existing databases cleanly to the new IT LODHA branding,
 * generic "Admin" label, dropped exclusions table, and new draw rules
 * (regenerating any existing draw automatically so it contains exactly 1 mutual pair
 * and a single one-directional loop for everyone else).
 */
function migrateLegacyDataAndDraw(db: Database.Database): void {
  const tx = db.transaction(() => {
    // Drop legacy tables if still present
    db.exec(`DROP TABLE IF EXISTS exclusions;`);
    db.exec(`DROP TABLE IF EXISTS email_outbox;`);

    // Add fixed pair columns to existing events tables if missing
    const eventCols = db
      .prepare(`PRAGMA table_info(events)`)
      .all() as Array<{ name: string }>;
    const colNames = new Set(eventCols.map((c) => c.name));
    if (!colNames.has('fixed_pair_a_id')) {
      db.exec(`ALTER TABLE events ADD COLUMN fixed_pair_a_id TEXT;`);
    }
    if (!colNames.has('fixed_pair_b_id')) {
      db.exec(`ALTER TABLE events ADD COLUMN fixed_pair_b_id TEXT;`);
    }

    // Add encrypted token column for copyable single-use invite links if missing
    const inviteCols = db
      .prepare(`PRAGMA table_info(invite_tokens)`)
      .all() as Array<{ name: string }>;
    if (!inviteCols.some((c) => c.name === 'token_encrypted')) {
      db.exec(`ALTER TABLE invite_tokens ADD COLUMN token_encrypted TEXT;`);
    }

    // Ensure every pending invited participant has a copyable active invite link
    const nowIso = new Date().toISOString();
    const expiryIso = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const pendingWithoutLink = db
      .prepare(
        `SELECT u.id
         FROM users u
         WHERE u.role = 'participant'
           AND u.status = 'invited'
           AND NOT EXISTS (
             SELECT 1 FROM invite_tokens t
             WHERE t.user_id = u.id
               AND t.used_at IS NULL
               AND t.token_encrypted IS NOT NULL
               AND t.expires_at > ?
           )`
      )
      .all(nowIso) as Array<{ id: string }>;
    if (pendingWithoutLink.length > 0) {
      const revokeStmt = db.prepare(
        `UPDATE invite_tokens SET used_at = ?, token_encrypted = NULL WHERE user_id = ? AND used_at IS NULL`
      );
      const insertStmt = db.prepare(
        `INSERT INTO invite_tokens (id, user_id, token_hash, token_encrypted, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      );
      for (const u of pendingWithoutLink) {
        const rawToken = generateOpaqueToken(24);
        revokeStmt.run(nowIso, u.id);
        insertStmt.run(crypto.randomUUID(), u.id, hashToken(rawToken), encryptInviteToken(rawToken), expiryIso, nowIso);
      }
    }

    // Ensure admin accounts are always labeled "Admin" (no personal name)
    db.prepare(`UPDATE users SET name = 'Admin', department = 'IT LODHA' WHERE role = 'admin'`).run();

    // Update legacy admin email identifier to "admin" if it hasn't conflicted
    const newAdminExists = db
      .prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`)
      .get(SEED_ADMIN_EMAIL);
    if (!newAdminExists) {
      db.prepare(
        `UPDATE users SET email = ? WHERE role = 'admin' AND LOWER(email) IN ('admin@northwind.example', 'admin@itlodha.example')`
      ).run(SEED_ADMIN_EMAIL);
    }

    // Update seeded sample participant emails from @northwind.example -> @itlodha.example
    const legacyUsers = db
      .prepare(`SELECT id, email FROM users WHERE role = 'participant' AND LOWER(email) LIKE '%@northwind.example'`)
      .all() as Array<{ id: string; email: string }>;
    for (const u of legacyUsers) {
      const targetEmail = u.email.replace(/@northwind\.example$/i, '@itlodha.example');
      const taken = db.prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`).get(targetEmail);
      if (!taken) {
        db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(targetEmail, u.id);
      }
    }

    // Rename legacy event name & guidelines
    db.prepare(
      `UPDATE events
       SET name = 'IT LODHA Secret Santa 2026',
           updated_at = ?
       WHERE id = ? AND name LIKE '%Northwind%'`
    ).run(new Date().toISOString(), DEFAULT_EVENT_ID);

    // Scrub personal admin name & exclusion mentions in existing audit log entries
    db.prepare(
      `UPDATE audit_logs SET actor_name = 'Admin' WHERE actor_name = 'Claire Bennett' OR actor_user_id IN (SELECT id FROM users WHERE role = 'admin')`
    ).run();
    db.prepare(
      `UPDATE audit_logs
       SET summary = 'Initialized IT LODHA Secret Santa 2026 with 10 sample participants.'
       WHERE action = 'event_created' AND (summary LIKE '%Northwind%' OR summary LIKE '%exclusion%')`
    ).run();

    // (email_outbox dropped above)

    // Regenerate any existing draw if it violates the current fixed-pair / single-loop rules
    const event = db
      .prepare(`SELECT draw_completed_at, fixed_pair_a_id, fixed_pair_b_id FROM events WHERE id = ?`)
      .get(DEFAULT_EVENT_ID) as
      | { draw_completed_at: string | null; fixed_pair_a_id: string | null; fixed_pair_b_id: string | null }
      | undefined;

    if (event?.draw_completed_at) {
      const participants = db
        .prepare(`SELECT id FROM users WHERE role = 'participant' AND status != 'deleted'`)
        .all() as Array<{ id: string }>;
      const participantIds = participants.map((p) => p.id);
      const fixedPair: [string, string] | null =
        event.fixed_pair_a_id && event.fixed_pair_b_id
          ? [event.fixed_pair_a_id, event.fixed_pair_b_id]
          : null;

      const existingAssignments = db
        .prepare(`SELECT giver_id AS giverId, receiver_id AS receiverId FROM assignments WHERE event_id = ?`)
        .all(DEFAULT_EVENT_ID) as Array<{ giverId: string; receiverId: string }>;

      const check = verifyDraw(existingAssignments, participantIds, fixedPair);
      if (!check.valid) {
        const minNeeded = fixedPair ? 5 : 3;
        if (participantIds.length >= minNeeded) {
          const fresh = generateSecretSantaDraw({ participantIds, fixedPair });
          const now = new Date().toISOString();
          db.prepare(`DELETE FROM assignments WHERE event_id = ?`).run(DEFAULT_EVENT_ID);
          const insertAssignment = db.prepare(
            `INSERT INTO assignments (id, event_id, giver_id, receiver_id, created_at)
             VALUES (?, ?, ?, ?, ?)`
          );
          for (const pair of fresh.assignments) {
            insertAssignment.run(
              crypto.randomUUID(),
              DEFAULT_EVENT_ID,
              pair.giverId,
              pair.receiverId,
              now
            );
          }
          db.prepare(`UPDATE events SET draw_completed_at = ?, updated_at = ? WHERE id = ?`).run(
            now,
            now,
            DEFAULT_EVENT_ID
          );
          writeAuditLog(
            db,
            { id: null, name: 'Admin' },
            'draw_regenerated',
            `Regenerated IT LODHA Secret Santa draw for ${participantIds.length} participants (${fixedPair ? 'fixed pair + single loop' : 'single loop, no mutual pairs'}).`
          );
        } else {
          db.prepare(`DELETE FROM assignments WHERE event_id = ?`).run(DEFAULT_EVENT_ID);
          db.prepare(`UPDATE events SET draw_completed_at = NULL, updated_at = ? WHERE id = ?`).run(
            new Date().toISOString(),
            DEFAULT_EVENT_ID
          );
        }
      }
    }
  });

  tx();
}

export function writeAuditLog(
  db: Database.Database,
  actor: { id: string | null; name: string },
  action: string,
  summary: string
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, action, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), actor.id, actor.name, action, summary, new Date().toISOString());
}
