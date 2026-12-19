import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DrawError,
  MIN_SHUFFLED_GROUP,
  generateSecretSantaDraw,
  verifyDraw,
} from '../src/server/draw.ts';

function analyzeCycles(assignments: Array<{ giverId: string; receiverId: string }>): number[] {
  const next = new Map(assignments.map((a) => [a.giverId, a.receiverId]));
  const visited = new Set<string>();
  const lengths: number[] = [];

  for (const giver of next.keys()) {
    if (visited.has(giver)) continue;
    let curr: string | undefined = giver;
    let len = 0;
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      len++;
      curr = next.get(curr);
    }
    lengths.push(len);
  }

  return lengths.sort((a, b) => a - b);
}

test('fixed pair example (6 people: A, B, C, D, E, F with fixed pair A and B)', () => {
  const participants = ['A', 'B', 'C', 'D', 'E', 'F'];
  const fixedPair: [string, string] = ['A', 'B'];
  const seenOrders = new Set<string>();

  for (let i = 0; i < 100; i++) {
    const result = generateSecretSantaDraw({ participantIds: participants, fixedPair });
    assert.equal(result.assignments.length, 6);

    const map = new Map(result.assignments.map((p) => [p.giverId, p.receiverId]));
    // Fixed pair locked to each other
    assert.equal(map.get('A'), 'B');
    assert.equal(map.get('B'), 'A');

    // Nobody in remaining group gives to or receives from A or B
    for (const p of ['C', 'D', 'E', 'F']) {
      assert.notEqual(map.get(p), 'A');
      assert.notEqual(map.get(p), 'B');
      assert.notEqual(map.get(p), p);
    }

    // Exactly 1 mutual pair (A<->B) and remaining 4 in one single loop
    assert.deepEqual(analyzeCycles(result.assignments), [2, 4]);
    assert.equal(result.mutualPairCount, 1);
    assert.equal(result.loopLength, 4);

    // Bijection
    assert.equal(new Set(result.assignments.map((a) => a.giverId)).size, 6);
    assert.equal(new Set(result.assignments.map((a) => a.receiverId)).size, 6);

    const check = verifyDraw(result.assignments, participants, fixedPair);
    assert.equal(check.valid, true, check.reason);

    seenOrders.add(['C', 'D', 'E', 'F'].map((x) => `${x}->${map.get(x)}`).join(','));
  }

  // Confirm re-randomization produces multiple distinct shuffles
  assert.ok(seenOrders.size > 1, 'Expected multiple distinct random loop orders across 100 draws');
});

test('fixed pair requires at least 3 participants remaining outside the pair', () => {
  assert.equal(MIN_SHUFFLED_GROUP, 3);

  for (const total of [2, 3, 4]) {
    const participants = Array.from({ length: total }, (_, i) => `p${i + 1}`);
    assert.throws(
      () =>
        generateSecretSantaDraw({
          participantIds: participants,
          fixedPair: ['p1', 'p2'],
        }),
      (err: unknown) =>
        err instanceof DrawError &&
        err.code === 'TOO_FEW_REMAINING' &&
        err.message.includes('At least 3 participants must remain outside the fixed pair')
    );
  }

  // 5 total (3 remaining outside fixed pair) succeeds
  const res = generateSecretSantaDraw({
    participantIds: ['A', 'B', 'C', 'D', 'E'],
    fixedPair: ['A', 'B'],
  });
  assert.deepEqual(analyzeCycles(res.assignments), [2, 3]);
  assert.equal(verifyDraw(res.assignments, ['A', 'B', 'C', 'D', 'E'], ['A', 'B']).valid, true);
});

test('no fixed pair set shuffles everyone in a single random loop with zero mutual pairs', () => {
  const participants = ['A', 'B', 'C', 'D', 'E', 'F'];
  const seen = new Set<string>();

  for (let i = 0; i < 100; i++) {
    const result = generateSecretSantaDraw({ participantIds: participants, fixedPair: null });
    assert.equal(result.assignments.length, 6);
    assert.equal(result.mutualPairCount, 0);
    assert.equal(result.loopLength, 6);
    assert.deepEqual(analyzeCycles(result.assignments), [6]);

    for (const pair of result.assignments) {
      assert.notEqual(pair.giverId, pair.receiverId);
    }

    const check = verifyDraw(result.assignments, participants, null);
    assert.equal(check.valid, true, check.reason);

    seen.add(result.assignments.map((a) => `${a.giverId}->${a.receiverId}`).sort().join(','));
  }

  assert.ok(seen.size > 1, 'Expected multiple distinct loops across 100 draws');
});

test('no fixed pair requires at least 3 participants', () => {
  for (const total of [0, 1, 2]) {
    const participants = Array.from({ length: total }, (_, i) => `p${i + 1}`);
    assert.throws(
      () => generateSecretSantaDraw({ participantIds: participants, fixedPair: null }),
      (err: unknown) => err instanceof DrawError && err.code === 'TOO_FEW_PARTICIPANTS'
    );
  }

  const res = generateSecretSantaDraw({ participantIds: ['A', 'B', 'C'], fixedPair: null });
  assert.deepEqual(analyzeCycles(res.assignments), [3]);
  assert.equal(res.mutualPairCount, 0);
});

test('rejects invalid fixed pairs (same person twice or unknown participant)', () => {
  const participants = ['A', 'B', 'C', 'D', 'E'];
  assert.throws(
    () => generateSecretSantaDraw({ participantIds: participants, fixedPair: ['A', 'A'] }),
    (err: unknown) => err instanceof DrawError && err.code === 'INVALID_FIXED_PAIR'
  );
  assert.throws(
    () => generateSecretSantaDraw({ participantIds: participants, fixedPair: ['A', 'Z'] }),
    (err: unknown) => err instanceof DrawError && err.code === 'FIXED_PAIR_NOT_FOUND'
  );
});

test('verifyDraw catches broken fixed pair, cross-assignment, and extra mutual pairs', () => {
  const participants = ['A', 'B', 'C', 'D', 'E', 'F'];

  // Wrong fixed pair (A->C instead of A->B)
  const wrongFixed = [
    { giverId: 'A', receiverId: 'C' },
    { giverId: 'C', receiverId: 'A' },
    { giverId: 'B', receiverId: 'D' },
    { giverId: 'D', receiverId: 'E' },
    { giverId: 'E', receiverId: 'F' },
    { giverId: 'F', receiverId: 'B' },
  ];
  assert.equal(verifyDraw(wrongFixed, participants, ['A', 'B']).valid, false);

  // Extra mutual pair inside remaining group ({C,D} and {E,F})
  const extraMutual = [
    { giverId: 'A', receiverId: 'B' },
    { giverId: 'B', receiverId: 'A' },
    { giverId: 'C', receiverId: 'D' },
    { giverId: 'D', receiverId: 'C' },
    { giverId: 'E', receiverId: 'F' },
    { giverId: 'F', receiverId: 'E' },
  ];
  assert.equal(verifyDraw(extraMutual, participants, ['A', 'B']).valid, false);

  // Single 6-cycle rejected when fixed pair is set
  const noPair = [
    { giverId: 'A', receiverId: 'B' },
    { giverId: 'B', receiverId: 'C' },
    { giverId: 'C', receiverId: 'D' },
    { giverId: 'D', receiverId: 'E' },
    { giverId: 'E', receiverId: 'F' },
    { giverId: 'F', receiverId: 'A' },
  ];
  assert.equal(verifyDraw(noPair, participants, ['A', 'B']).valid, false);

  // Mutual pair rejected when NO fixed pair is set
  const withPairWhenNone = [
    { giverId: 'A', receiverId: 'B' },
    { giverId: 'B', receiverId: 'A' },
    { giverId: 'C', receiverId: 'D' },
    { giverId: 'D', receiverId: 'E' },
    { giverId: 'E', receiverId: 'F' },
    { giverId: 'F', receiverId: 'C' },
  ];
  assert.equal(verifyDraw(withPairWhenNone, participants, null).valid, false);
});
