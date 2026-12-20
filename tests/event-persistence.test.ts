import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { DEFAULT_EVENT_ID, closeDb, getDb } from '../src/server/db.ts';

function extractCookie(setCookieHeader: string | string[] | null): string {
  if (!setCookieHeader) return '';
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return first.split(';')[0] ?? '';
}

async function waitForServer(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/config`);
      if (res.ok) return;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

function startTestServer(dbPath: string, port: number, adminPassword: string): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_PATH: dbPath,
      SEED_ADMIN_PASSWORD: adminPassword,
      NODE_ENV: 'production',
    },
    stdio: 'pipe',
  });
}

async function stopTestServer(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, 4000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    proc.kill('SIGTERM');
  });
}

test('SQLite stores a single Event record directly in the .db file without WAL and seed never overwrites it', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'santa-db-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const prevDbPath = process.env.DATABASE_PATH;
  const prevSeedPw = process.env.SEED_ADMIN_PASSWORD;

  try {
    process.env.DATABASE_PATH = dbPath;
    process.env.SEED_ADMIN_PASSWORD = 'TestPassword123!';

    const db1 = getDb();
    const journalMode = db1.pragma('journal_mode', { simple: true });
    assert.equal(journalMode, 'delete');

    db1.prepare(
      `UPDATE events
       SET name = ?, budget_min = ?, budget_max = ?, currency = ?, exchange_date = ?, wishlist_deadline = ?, rules = ?
       WHERE id = ?`
    ).run(
      'Custom Holiday Gala 2026',
      500,
      1500,
      'INR',
      '2026-12-24',
      '2026-12-18',
      'Wrap gifts in gold paper.',
      DEFAULT_EVENT_ID
    );
    closeDb();

    // Confirm no orphaned WAL/SHM files exist and main DB file contains all writes
    assert.equal(fs.existsSync(dbPath), true);
    assert.equal(fs.existsSync(`${dbPath}-wal`), false);
    assert.equal(fs.existsSync(`${dbPath}-shm`), false);

    // Re-open DB (simulating server restart + seed check)
    const db2 = getDb();
    const rows = db2.prepare(`SELECT * FROM events`).all() as Array<Record<string, unknown>>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, DEFAULT_EVENT_ID);
    assert.equal(rows[0].name, 'Custom Holiday Gala 2026');
    assert.equal(rows[0].budget_min, 500);
    assert.equal(rows[0].budget_max, 1500);
    assert.equal(rows[0].currency, 'INR');
    assert.equal(rows[0].exchange_date, '2026-12-24');
    assert.equal(rows[0].wishlist_deadline, '2026-12-18');
    assert.equal(rows[0].rules, 'Wrap gifts in gold paper.');
  } finally {
    closeDb();
    if (prevDbPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevDbPath;
    if (prevSeedPw === undefined) delete process.env.SEED_ADMIN_PASSWORD;
    else process.env.SEED_ADMIN_PASSWORD = prevSeedPw;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('saved event details and fixed pair persist across logout, login, and full server restart', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'santa-srv-test-'));
  const dbPath = path.join(tmpDir, 'event.db');
  const port = 3456;
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminPassword = 'TestPassword123!';

  const updatedPayload = {
    name: 'IT LODHA Annual Exchange 2026',
    budgetMin: 1000,
    budgetMax: 2500,
    currency: 'INR',
    wishlistDeadline: '2026-12-21',
    exchangeDate: '2026-12-25',
    rules: 'Bring wrapped gifts to the main lounge by 4 PM.',
  };

  let proc = startTestServer(dbPath, port, adminPassword);
  try {
    await waitForServer(baseUrl);

    // 1. Admin logs in
    let loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin', password: adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    let cookie = extractCookie(loginRes.headers.get('set-cookie'));
    let csrf = ((await loginRes.json()) as { csrfToken: string }).csrfToken;
    assert.match(loginRes.headers.get('cache-control') || '', /no-store/);

    // 2. Admin saves event details
    const saveRes = await fetch(`${baseUrl}/api/admin/event`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-CSRF-Token': csrf,
      },
      body: JSON.stringify(updatedPayload),
    });
    assert.equal(saveRes.status, 200);
    const saved = ((await saveRes.json()) as { event: Record<string, unknown> }).event;
    assert.equal(saved.name, updatedPayload.name);
    assert.equal(saved.budgetMin, updatedPayload.budgetMin);
    assert.equal(saved.budgetMax, updatedPayload.budgetMax);
    assert.equal(saved.currency, updatedPayload.currency);

    // Also save a fixed pair and confirm it persists too
    const partsRes = await fetch(`${baseUrl}/api/admin/participants`, {
      headers: { Cookie: cookie },
    });
    const participants = ((await partsRes.json()) as { participants: Array<{ id: string }> }).participants;
    assert.ok(participants.length >= 2);
    const fpA = participants[0].id;
    const fpB = participants[1].id;
    const fpSaveRes = await fetch(`${baseUrl}/api/admin/draw/fixed-pair`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-CSRF-Token': csrf,
      },
      body: JSON.stringify({ aId: fpA, bId: fpB }),
    });
    assert.equal(fpSaveRes.status, 200);

    // 3. Admin logs out
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-CSRF-Token': csrf },
    });
    assert.equal(logoutRes.status, 200);

    // 4. Admin logs back in and verifies saved values
    loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin', password: adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    cookie = extractCookie(loginRes.headers.get('set-cookie'));
    csrf = ((await loginRes.json()) as { csrfToken: string }).csrfToken;

    let dashRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Cookie: cookie },
    });
    assert.equal(dashRes.status, 200);
    assert.match(dashRes.headers.get('cache-control') || '', /no-store/);
    let dashEvent = ((await dashRes.json()) as { event: Record<string, unknown> }).event;
    assert.equal(dashEvent.name, updatedPayload.name);
    assert.equal(dashEvent.budgetMin, updatedPayload.budgetMin);
    assert.equal(dashEvent.budgetMax, updatedPayload.budgetMax);
    assert.equal(dashEvent.currency, updatedPayload.currency);
    assert.equal(dashEvent.wishlistDeadline, updatedPayload.wishlistDeadline);
    assert.equal(dashEvent.exchangeDate, updatedPayload.exchangeDate);
    assert.equal(dashEvent.rules, updatedPayload.rules);

    // 5. Restart server completely
    await stopTestServer(proc);
    assert.equal(fs.existsSync(`${dbPath}-wal`), false);

    proc = startTestServer(dbPath, port, adminPassword);
    await waitForServer(baseUrl);

    // 6. Log back in after restart and confirm BOTH dashboard and draw fixed pair survived
    loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin', password: adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    cookie = extractCookie(loginRes.headers.get('set-cookie'));

    dashRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Cookie: cookie },
    });
    dashEvent = ((await dashRes.json()) as { event: Record<string, unknown> }).event;
    assert.equal(dashEvent.name, updatedPayload.name);
    assert.equal(dashEvent.budgetMin, updatedPayload.budgetMin);
    assert.equal(dashEvent.budgetMax, updatedPayload.budgetMax);
    assert.equal(dashEvent.currency, updatedPayload.currency);
    assert.equal(dashEvent.wishlistDeadline, updatedPayload.wishlistDeadline);
    assert.equal(dashEvent.exchangeDate, updatedPayload.exchangeDate);
    assert.equal(dashEvent.rules, updatedPayload.rules);

    const drawRes = await fetch(`${baseUrl}/api/admin/draw/status`, {
      headers: { Cookie: cookie },
    });
    const drawData = (await drawRes.json()) as { fixedPair: { aId: string; bId: string } | null };
    assert.deepEqual(drawData.fixedPair, { aId: fpA, bId: fpB });
  } finally {
    await stopTestServer(proc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
