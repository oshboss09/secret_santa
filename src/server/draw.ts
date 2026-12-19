import crypto from 'node:crypto';

export interface DrawAssignment {
  giverId: string;
  receiverId: string;
}

export type FixedPair = [string, string] | null;

export interface DrawOptions {
  participantIds: string[];
  /** Optional fixed mutual pair [personAId, personBId] locked to each other */
  fixedPair?: FixedPair;
  /** Optional deterministic RNG returning [0, 1) for unit tests; defaults to crypto.randomInt */
  rng?: () => number;
}

export interface DrawResult {
  assignments: DrawAssignment[];
  mutualPairCount: number;
  loopLength: number;
}

export class DrawError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DrawError';
    this.code = code;
  }
}

export const MIN_SHUFFLED_GROUP = 3;

function secureShuffle<T>(items: T[], rng?: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng ? Math.floor(rng() * (i + 1)) : crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Checks whether the participant list and optional fixed pair satisfy all draw rules.
 */
export function diagnoseDrawFeasibility(
  participantIds: string[],
  fixedPair?: FixedPair
): { feasible: boolean; reason?: string; code?: string } {
  const ids = Array.from(new Set(participantIds));
  const idSet = new Set(ids);

  if (fixedPair) {
    const [a, b] = fixedPair;
    if (!a || !b || a === b) {
      return {
        feasible: false,
        code: 'INVALID_FIXED_PAIR',
        reason: 'The fixed pair must contain two different participants.',
      };
    }
    if (!idSet.has(a) || !idSet.has(b)) {
      return {
        feasible: false,
        code: 'FIXED_PAIR_NOT_FOUND',
        reason: 'One or both participants in the fixed pair are no longer in the active roster.',
      };
    }
    const remainingCount = ids.length - 2;
    if (remainingCount < MIN_SHUFFLED_GROUP) {
      const needed = MIN_SHUFFLED_GROUP - remainingCount;
      return {
        feasible: false,
        code: 'TOO_FEW_REMAINING',
        reason: `At least ${MIN_SHUFFLED_GROUP} participants must remain outside the fixed pair (currently ${remainingCount} remaining). Please add ${needed} more participant${needed === 1 ? '' : 's'} or clear the fixed pair.`,
      };
    }
    return { feasible: true };
  }

  if (ids.length < MIN_SHUFFLED_GROUP) {
    const needed = MIN_SHUFFLED_GROUP - ids.length;
    return {
      feasible: false,
      code: 'TOO_FEW_PARTICIPANTS',
      reason: `At least ${MIN_SHUFFLED_GROUP} participants are required to run a draw with no mutual pairs (currently ${ids.length}). Please add ${needed} more participant${needed === 1 ? '' : 's'}.`,
    };
  }

  return { feasible: true };
}

/**
 * Verifies every invariant on a computed draw:
 * - Every participant gives to exactly 1 person and receives from exactly 1 person.
 * - Nobody is assigned to themselves.
 * - If fixedPair [A, B] is set:
 *   - A -> B and B -> A (exactly 1 mutual pair total).
 *   - Nobody outside [A, B] gives to or receives from A or B.
 *   - All remaining (n - 2 >= 3) participants form a single one-directional loop.
 * - If no fixedPair is set:
 *   - All n (>= 3) participants form a single one-directional loop with zero mutual pairs.
 */
export function verifyDraw(
  assignments: DrawAssignment[],
  participantIds: string[],
  fixedPair?: FixedPair
): { valid: boolean; reason?: string; mutualPairCount: number; loopLength: number } {
  const uniqueIds = Array.from(new Set(participantIds));

  const diagnosis = diagnoseDrawFeasibility(uniqueIds, fixedPair);
  if (!diagnosis.feasible) {
    return {
      valid: false,
      reason: diagnosis.reason,
      mutualPairCount: 0,
      loopLength: 0,
    };
  }

  if (assignments.length !== uniqueIds.length) {
    return {
      valid: false,
      reason: `Expected ${uniqueIds.length} assignments but received ${assignments.length}.`,
      mutualPairCount: 0,
      loopLength: 0,
    };
  }

  const idSet = new Set(uniqueIds);
  const givers = new Set<string>();
  const receivers = new Set<string>();
  const next = new Map<string, string>();

  for (const { giverId, receiverId } of assignments) {
    if (!idSet.has(giverId) || !idSet.has(receiverId)) {
      return {
        valid: false,
        reason: 'Assignment references an unknown participant.',
        mutualPairCount: 0,
        loopLength: 0,
      };
    }
    if (giverId === receiverId) {
      return {
        valid: false,
        reason: `Self-assignment detected for ${giverId}.`,
        mutualPairCount: 0,
        loopLength: 0,
      };
    }
    if (givers.has(giverId)) {
      return {
        valid: false,
        reason: `Participant ${giverId} gives more than once.`,
        mutualPairCount: 0,
        loopLength: 0,
      };
    }
    if (receivers.has(receiverId)) {
      return {
        valid: false,
        reason: `Participant ${receiverId} receives more than once.`,
        mutualPairCount: 0,
        loopLength: 0,
      };
    }
    givers.add(giverId);
    receivers.add(receiverId);
    next.set(giverId, receiverId);
  }

  // Decompose into cycles
  const visited = new Set<string>();
  const cycleLengths: number[] = [];
  for (const start of uniqueIds) {
    if (visited.has(start)) continue;
    let curr: string | undefined = start;
    let len = 0;
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      len++;
      curr = next.get(curr);
    }
    cycleLengths.push(len);
  }

  const mutualPairCount = cycleLengths.filter((len) => len === 2).length;

  if (fixedPair) {
    const [a, b] = fixedPair;
    if (next.get(a) !== b || next.get(b) !== a) {
      return {
        valid: false,
        reason: 'Fixed pair participants are not assigned to each other.',
        mutualPairCount,
        loopLength: 0,
      };
    }
    const expectedLoop = uniqueIds.length - 2;
    const otherCycles = cycleLengths.filter((len) => len !== 2);
    if (mutualPairCount !== 1 || otherCycles.length !== 1 || otherCycles[0] !== expectedLoop) {
      return {
        valid: false,
        reason: `Expected the fixed pair plus a single one-directional loop of ${expectedLoop}, found cycles [${cycleLengths.join(', ')}].`,
        mutualPairCount,
        loopLength: otherCycles[0] ?? 0,
      };
    }
    return { valid: true, mutualPairCount: 1, loopLength: expectedLoop };
  }

  // No fixed pair: everyone must form a single loop with zero mutual pairs
  if (mutualPairCount !== 0) {
    return {
      valid: false,
      reason: `No mutual pairs are allowed when no fixed pair is set, found ${mutualPairCount}.`,
      mutualPairCount,
      loopLength: 0,
    };
  }

  if (cycleLengths.length !== 1 || cycleLengths[0] !== uniqueIds.length) {
    return {
      valid: false,
      reason: `Expected all ${uniqueIds.length} participants in a single loop, found cycles [${cycleLengths.join(', ')}].`,
      mutualPairCount: 0,
      loopLength: cycleLengths[0] ?? 0,
    };
  }

  return { valid: true, mutualPairCount: 0, loopLength: uniqueIds.length };
}

/**
 * Generates a cryptographically secure Secret Santa draw on the server:
 * - If fixedPair [A, B] is set:
 *   - A -> B and B -> A.
 *   - Shuffles all remaining participants (>= 3) into a single one-directional loop.
 * - If no fixedPair is set:
 *   - Shuffles all participants (>= 3) into a single one-directional loop with zero mutual pairs.
 */
export function generateSecretSantaDraw(options: DrawOptions): DrawResult {
  const { participantIds, fixedPair = null, rng } = options;
  const ids = Array.from(new Set(participantIds));

  const diagnosis = diagnoseDrawFeasibility(ids, fixedPair);
  if (!diagnosis.feasible) {
    throw new DrawError(
      diagnosis.code ?? 'INFEASIBLE',
      diagnosis.reason ?? 'Cannot generate a valid draw with the current participants.'
    );
  }

  const assignments: DrawAssignment[] = [];
  let loopIds: string[];

  if (fixedPair) {
    const [a, b] = fixedPair;
    assignments.push({ giverId: a, receiverId: b });
    assignments.push({ giverId: b, receiverId: a });
    loopIds = secureShuffle(
      ids.filter((id) => id !== a && id !== b),
      rng
    );
  } else {
    loopIds = secureShuffle(ids, rng);
  }

  for (let i = 0; i < loopIds.length; i++) {
    const receiverId = i === loopIds.length - 1 ? loopIds[0] : loopIds[i + 1];
    assignments.push({ giverId: loopIds[i], receiverId });
  }

  const check = verifyDraw(assignments, ids, fixedPair);
  if (!check.valid) {
    throw new DrawError('VERIFICATION_FAILED', check.reason ?? 'Generated draw failed validation.');
  }

  return {
    assignments,
    mutualPairCount: check.mutualPairCount,
    loopLength: check.loopLength,
  };
}
