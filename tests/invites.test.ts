import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptInviteToken, encryptInviteToken } from '../src/server/inviteLinks.ts';
import {
  buildAllInvitesMessage,
  buildDrawAnnouncementMessage,
  buildExchangeReminderMessage,
  buildPersonalInviteMessage,
  buildWishlistReminderMessage,
} from '../src/lib/messages.ts';

test('invite tokens encrypt and decrypt cleanly and reject tampering', () => {
  const key = crypto.randomBytes(32);
  const rawToken = 'sample-opaque-token-123456';
  const encrypted = encryptInviteToken(rawToken, key);

  assert.notEqual(encrypted, rawToken);
  assert.equal(decryptInviteToken(encrypted, key), rawToken);

  // Wrong key fails
  const wrongKey = crypto.randomBytes(32);
  assert.equal(decryptInviteToken(encrypted, wrongKey), null);

  // Tampered ciphertext fails GCM verification
  const [iv, tag, data] = encrypted.split('.');
  const flipped = data.slice(0, -1) + (data.endsWith('A') ? 'B' : 'A');
  assert.equal(decryptInviteToken(`${iv}.${tag}.${flipped}`, key), null);
});

test('personal and group invite messages include IT LODHA name and each personal link', () => {
  const single = buildPersonalInviteMessage({
    name: 'Priya Nair',
    eventName: 'IT LODHA Secret Santa 2026',
    inviteUrl: 'https://example.com/invite?token=abc',
    expiresAt: '2026-12-30',
  });
  assert.match(single, /Priya Nair/);
  assert.match(single, /IT LODHA Secret Santa 2026/);
  assert.match(single, /https:\/\/example\.com\/invite\?token=abc/);
  assert.match(single, /single-use/i);

  const all = buildAllInvitesMessage({
    eventName: 'IT LODHA Secret Santa 2026',
    appUrl: 'https://example.com',
    items: [
      { name: 'Amara', inviteUrl: 'https://example.com/invite?token=1' },
      { name: 'Liam', inviteUrl: 'https://example.com/invite?token=2' },
    ],
  });
  assert.match(all, /IT LODHA/);
  assert.match(all, /Amara: https:\/\/example\.com\/invite\?token=1/);
  assert.match(all, /Liam: https:\/\/example\.com\/invite\?token=2/);
  assert.match(all, /expires in 14 days/i);
});

test('reminder and draw announcement messages are pre-filled with event details', () => {
  const event = {
    name: 'IT LODHA Secret Santa 2026',
    budgetMin: 30,
    budgetMax: 50,
    currency: 'USD',
    exchangeDate: '2026-12-23',
    wishlistDeadline: '2026-12-20',
    drawCompletedAt: '2026-12-19T10:00:00.000Z',
  };

  const wishlist = buildWishlistReminderMessage(event, 'https://example.com');
  assert.match(wishlist, /IT LODHA Secret Santa 2026/);
  assert.match(wishlist, /Dec 20, 2026/);
  assert.match(wishlist, /\$30–\$50 USD/);

  const exchange = buildExchangeReminderMessage(event, 'https://example.com');
  assert.match(exchange, /IT LODHA Secret Santa 2026/);
  assert.match(exchange, /Dec 23, 2026/);
  assert.match(exchange, /\$30–\$50 USD/);

  const draw = buildDrawAnnouncementMessage(event, 'https://example.com');
  assert.match(draw, /IT LODHA Secret Santa/);
  assert.match(draw, /draw is complete/i);
  assert.match(draw, /\$30–\$50 USD/);
  assert.match(draw, /Dec 23, 2026/);
});
