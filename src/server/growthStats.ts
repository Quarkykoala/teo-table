import type { DatabaseSync } from 'node:sqlite';
import { SEED_AUTHOR_ID } from './seed.ts';

export interface TopInviter {
  userId: string;
  displayName: string | null;
  invited: number;
  activated: number;
}

export interface GrowthStats {
  members: number;
  membersActive: number;
  invitesIssued: number;
  invitesUsed: number;
  inviteUseRate: number;
  invitedMembers: number;
  invitedActivated: number;
  activationRate: number;
  viralCoefficient: number;
  topInviters: TopInviter[];
  prompts: number;
  answers: number;
  answersPerPrompt: number;
  unansweredPromptShare: number;
  medianMinutesToFirstAnswer: number | null;
}

export interface GrowthStatsOptions {
  now?: number;
  sinceDays?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function count(db: DatabaseSync, sql: string, params: Array<string | number>): number {
  const row = db.prepare(sql).get(...params) as { n?: number | bigint } | undefined;
  return Number(row?.n ?? 0);
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

/**
 * Read-only growth metrics for the operator.
 *
 * The seed author ("the-wall") and banned users are excluded from every metric and from
 * every count of posts or invites they authored, used or received. When `sinceDays` is
 * given, every count is restricted by `created_at >= now - sinceDays * 24h` (posts,
 * answers, invites, invitees and member joins); without it the report is all time.
 *
 * Viral coefficient: activated invitees in the window divided by the members who were
 * already active when the window began (non-seed, non-banned users with a prompt or
 * answer before the window start). For an all-time report the denominator is members
 * who had invite codes (non-seed, non-banned users who issued at least one invite).
 * The result is 0 when the denominator is 0.
 */
export function growthStats(db: DatabaseSync, opts: GrowthStatsOptions = {}): GrowthStats {
  const now = opts.now ?? Date.now();
  const windowStart = opts.sinceDays !== undefined ? now - opts.sinceDays * DAY_MS : null;

  const pGate = windowStart !== null ? ' AND p.created_at >= ?' : '';
  const aGate = windowStart !== null ? ' AND a.created_at >= ?' : '';
  const postGateParams: number[] = windowStart !== null ? [windowStart] : [];

  const membersParams: Array<string | number> = [SEED_AUTHOR_ID];
  let membersSql = 'SELECT COUNT(*) AS n FROM users u WHERE u.id != ? AND u.banned_at IS NULL AND u.deleted_at IS NULL';
  if (windowStart !== null) {
    membersSql += ' AND u.created_at >= ?';
    membersParams.push(windowStart);
  }
  const members = count(db, membersSql, membersParams);

  const membersActive = count(
    db,
    `SELECT COUNT(*) AS n FROM users u
      WHERE u.id != ? AND u.banned_at IS NULL
        AND (EXISTS (SELECT 1 FROM prompts p WHERE p.user_id = u.id${pGate})
          OR EXISTS (SELECT 1 FROM answers a WHERE a.user_id = u.id${aGate}))`,
    [SEED_AUTHOR_ID, ...postGateParams, ...postGateParams],
  );

  const prompts = count(
    db,
    `SELECT COUNT(*) AS n FROM prompts p
       JOIN users u ON u.id = p.user_id
      WHERE u.id != ? AND u.banned_at IS NULL${pGate}`,
    [SEED_AUTHOR_ID, ...postGateParams],
  );

  const answers = count(
    db,
    `SELECT COUNT(*) AS n FROM answers a
       JOIN users u ON u.id = a.user_id
      WHERE u.id != ? AND u.banned_at IS NULL${aGate}`,
    [SEED_AUTHOR_ID, ...postGateParams],
  );

  const unansweredPrompts = count(
    db,
    `SELECT COUNT(*) AS n FROM prompts p
       JOIN users u ON u.id = p.user_id
      WHERE u.id != ? AND u.banned_at IS NULL${pGate}
        AND NOT EXISTS (
          SELECT 1 FROM answers a
            JOIN users au ON au.id = a.user_id
           WHERE a.prompt_id = p.id AND au.id != ? AND au.banned_at IS NULL${aGate}
        )`,
    [SEED_AUTHOR_ID, ...postGateParams, SEED_AUTHOR_ID, ...postGateParams],
  );

  const firstAnswerRows = db
    .prepare(
      `SELECT p.id AS id, p.created_at AS promptCreatedAt, MIN(a.created_at) AS firstAnswerAt
         FROM prompts p
         JOIN users u ON u.id = p.user_id
         JOIN answers a ON a.prompt_id = p.id
         JOIN users au ON au.id = a.user_id
        WHERE u.id != ? AND u.banned_at IS NULL${pGate}
          AND au.id != ? AND au.banned_at IS NULL${aGate}
        GROUP BY p.id`,
    )
    .all(SEED_AUTHOR_ID, ...postGateParams, SEED_AUTHOR_ID, ...postGateParams) as Array<{
    id: number;
    promptCreatedAt: number;
    firstAnswerAt: number;
  }>;

  const durationsMs = firstAnswerRows
    .map((row) => Number(row.firstAnswerAt) - Number(row.promptCreatedAt))
    .sort((left, right) => left - right);
  let medianMinutesToFirstAnswer: number | null = null;
  if (durationsMs.length > 0) {
    const middle = Math.floor(durationsMs.length / 2);
    const medianMs =
      durationsMs.length % 2 === 1
        ? durationsMs[middle]
        : (durationsMs[middle - 1] + durationsMs[middle]) / 2;
    medianMinutesToFirstAnswer = medianMs / 60_000;
  }

  let invitesIssuedSql = `
    SELECT COUNT(*) AS n FROM invites i
      LEFT JOIN users inviter ON inviter.id = i.inviter_id
     WHERE (i.inviter_id IS NULL OR (i.inviter_id != ? AND inviter.banned_at IS NULL))`;
  const invitesIssuedParams: Array<string | number> = [SEED_AUTHOR_ID];
  if (windowStart !== null) {
    invitesIssuedSql += ' AND i.created_at >= ?';
    invitesIssuedParams.push(windowStart);
  }
  const invitesIssued = count(db, invitesIssuedSql, invitesIssuedParams);

  let invitesUsedSql = `
    SELECT COUNT(*) AS n FROM invites i
      LEFT JOIN users inviter ON inviter.id = i.inviter_id
      JOIN users invitee ON invitee.id = i.used_by
     WHERE (i.inviter_id IS NULL OR (i.inviter_id != ? AND inviter.banned_at IS NULL))
       AND i.used_by IS NOT NULL
       AND i.used_by != ? AND invitee.banned_at IS NULL`;
  const invitesUsedParams: Array<string | number> = [SEED_AUTHOR_ID, SEED_AUTHOR_ID];
  if (windowStart !== null) {
    invitesUsedSql += ' AND i.created_at >= ?';
    invitesUsedParams.push(windowStart);
  }
  const invitesUsed = count(db, invitesUsedSql, invitesUsedParams);

  const inviteUseRate = ratio(invitesUsed, invitesIssued);

  const invitedParams: Array<string | number> = [SEED_AUTHOR_ID];
  let invitedMembersSql = `
    SELECT COUNT(*) AS n FROM users u
     WHERE u.id != ? AND u.banned_at IS NULL AND u.invited_by IS NOT NULL`;
  if (windowStart !== null) {
    invitedMembersSql += ' AND u.created_at >= ?';
    invitedParams.push(windowStart);
  }
  const invitedMembers = count(db, invitedMembersSql, invitedParams);

  const invitedActivated = count(
    db,
    `SELECT COUNT(*) AS n FROM users u
      WHERE u.id != ? AND u.banned_at IS NULL AND u.invited_by IS NOT NULL${
        windowStart !== null ? ' AND u.created_at >= ?' : ''
      }
        AND (EXISTS (SELECT 1 FROM prompts p WHERE p.user_id = u.id${pGate})
          OR EXISTS (SELECT 1 FROM answers a WHERE a.user_id = u.id${aGate}))`,
    [
      SEED_AUTHOR_ID,
      ...(windowStart !== null ? [windowStart] : []),
      ...postGateParams,
      ...postGateParams,
    ],
  );

  const activationRate = ratio(invitedActivated, invitedMembers);

  // Denominator for the viral coefficient, per the formula in the function doc comment.
  const viralDenominator =
    windowStart !== null
      ? count(
          db,
          `SELECT COUNT(*) AS n FROM users u
            WHERE u.id != ? AND u.banned_at IS NULL
              AND (EXISTS (SELECT 1 FROM prompts p WHERE p.user_id = u.id AND p.created_at < ?)
                OR EXISTS (SELECT 1 FROM answers a WHERE a.user_id = u.id AND a.created_at < ?))`,
          [SEED_AUTHOR_ID, windowStart, windowStart],
        )
      : count(
          db,
          `SELECT COUNT(*) AS n FROM users u
            WHERE u.id != ? AND u.banned_at IS NULL
              AND EXISTS (SELECT 1 FROM invites i WHERE i.inviter_id = u.id)`,
          [SEED_AUTHOR_ID],
        );
  const viralCoefficient = ratio(invitedActivated, viralDenominator);

  const topParams: Array<string | number> = [
    ...postGateParams,
    ...postGateParams,
    SEED_AUTHOR_ID,
    SEED_AUTHOR_ID,
    ...(windowStart !== null ? [windowStart] : []),
  ];
  const topInviters = (
    db
      .prepare(
        `SELECT u.invited_by AS userId,
                inviter.display_name AS displayName,
                COUNT(*) AS invited,
                SUM(CASE WHEN (
                  EXISTS (SELECT 1 FROM prompts p WHERE p.user_id = u.id${pGate})
                  OR EXISTS (SELECT 1 FROM answers a WHERE a.user_id = u.id${aGate})
                ) THEN 1 ELSE 0 END) AS activated
           FROM users u
           JOIN users inviter ON inviter.id = u.invited_by
          WHERE u.id != ? AND u.banned_at IS NULL
            AND u.invited_by IS NOT NULL
            AND inviter.id != ? AND inviter.banned_at IS NULL${
              windowStart !== null ? ' AND u.created_at >= ?' : ''
            }
          GROUP BY u.invited_by, inviter.display_name
          ORDER BY activated DESC, invited DESC, inviter.display_name ASC, userId ASC
          LIMIT 10`,
      )
      .all(...topParams) as Array<{
      userId: string;
      displayName: string | null;
      invited: number;
      activated: number;
    }>
  ).map((row) => ({
    userId: String(row.userId),
    displayName: row.displayName === null || row.displayName === undefined ? null : String(row.displayName),
    invited: Number(row.invited),
    activated: Number(row.activated),
  }));

  return {
    members,
    membersActive,
    invitesIssued,
    invitesUsed,
    inviteUseRate,
    invitedMembers,
    invitedActivated,
    activationRate,
    viralCoefficient,
    topInviters,
    prompts,
    answers,
    answersPerPrompt: ratio(answers, prompts),
    unansweredPromptShare: ratio(unansweredPrompts, prompts),
    medianMinutesToFirstAnswer,
  };
}
