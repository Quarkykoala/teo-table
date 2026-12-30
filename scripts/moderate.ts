/**
 * Moderation from the command line, against the same database the server uses.
 *
 *   npm run moderate -- reported            items with at least one report, most reported first
 *   npm run moderate -- flagged             posts a model thinks need a look (it hides nothing itself)
 *   npm run moderate -- looks-fine prompt 12  take a post off that list; the post stays as it is
 *   npm run moderate -- recent [count]      the newest prompts and answers (default 20)
 *   npm run moderate -- remove prompt 12    delete a prompt, its answers and their reports
 *   npm run moderate -- remove answer 34    delete one answer and its reports
 *   npm run moderate -- restore prompt 12   clear an item's reports, so it shows again
 *   npm run moderate -- invite [count]      make invite links for new members (default 1)
 *   npm run moderate -- group <label> [maxUses=30] [hours=48]  make a multi-use group invite link
 *   npm run moderate -- groups              list group invites (code, label, uses/max, expiry, revoked)
 *   npm run moderate -- revoke-group <code>  stop a group invite code working
 *   npm run moderate -- ban-group <code>     ban everyone who joined through a group code
 *   npm run moderate -- who prompt 12       who wrote it (even if anonymous), and who invited them
 *   npm run moderate -- user <userId>       a member: name, inviter, invitees, posts
 *   npm run moderate -- ban <userId> [--branch]   ban someone (and everyone they invited)
 *   npm run moderate -- unban <userId>
 *   npm run moderate -- export <userId>     print a member's data as JSON, for someone who cannot sign in
 *   npm run moderate -- erase <userId> --yes  permanently delete a member's account and data
 *   npm run moderate -- waitlist            show waitlist queue counts by state
 *   npm run moderate -- stats [days]        growth metrics (members, invites, activation, viral coefficient)
 *   npm run moderate -- drip [count]        dispatch a batch of waitlist drip invites now
 *   npm run moderate -- suppress <email> [reason]  suppress an email from future drip runs
 *   npm run moderate -- table-reports        reported table seats, with blocked members marked
 *   npm run moderate -- room-reports         reported rooms with their last 50 messages
 *
 * Invite links use APP_ORIGIN (e.g. https://twotable.app), else http://localhost:3000.
 *
 * Uses DATABASE_PATH (default data/wall.db). Safe to run while the server is up (SQLite WAL).
 */

import 'dotenv/config';
import fs from 'node:fs';
import {
  banGroupMembers,
  banUser,
  createGroupInvite,
  createRootInvites,
  inviteBranch,
  listGroupInvites,
  normalizeInviteCode,
  revokeGroupInvite,
  unbanUser,
} from '../src/server/accounts.ts';
import { deleteAccount, exportAccount } from '../src/server/accountData.ts';
import { createDatabase } from '../src/server/db.ts';
import { createEmailSenderFromEnv } from '../src/server/email.ts';
import type { OverlapView } from '../src/types.ts';
import { growthStats } from '../src/server/growthStats.ts';
import {
  ROOM_SEAT_REPORT_ITEM_TYPE,
  TABLE_REPORT_BLOCK_THRESHOLD,
  TABLE_SEAT_REPORT_ITEM_TYPE,
} from '../src/server/tables.ts';
import { clearFlag, listFlagged } from '../src/server/wallReview.ts';
import {
  dispatchWaitlistDrip,
  getWaitlistSummary,
  parseDripBatchSize,
  parseInviteExpiryDays,
  suppressWaitlistByEmail,
  type SuppressionReason,
} from '../src/server/waitlist.ts';

type ItemType = 'prompt' | 'answer';

const databasePath = process.env.DATABASE_PATH || 'data/wall.db';
if (!fs.existsSync(databasePath)) {
  console.error(`No database at ${databasePath}. Set DATABASE_PATH.`);
  process.exit(1);
}

// The tool may run before the server has started on a new release; bring the schema up to date.
const db = createDatabase(databasePath);

const appOrigin = (process.env.APP_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');

const [command, ...args] = process.argv.slice(2);

function preview(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 77)}…` : oneLine;
}

function when(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16);
}

function parseItem(): { itemType: ItemType; itemId: number } {
  const [type, id] = args;
  const itemId = Number(id);
  if ((type !== 'prompt' && type !== 'answer') || !Number.isInteger(itemId) || itemId < 1) {
    console.error('Expected: prompt <id> or answer <id>');
    process.exit(1);
  }
  return { itemType: type, itemId };
}

function itemExists(itemType: ItemType, itemId: number): boolean {
  const table = itemType === 'prompt' ? 'prompts' : 'answers';
  return db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(itemId) !== undefined;
}

function listReported(): void {
  const rows = db
    .prepare(
      `SELECT r.item_type AS type, r.item_id AS id, COUNT(*) AS reports,
              COALESCE(p.text, a.text) AS text, MAX(r.created_at) AS last
         FROM reports r
         LEFT JOIN prompts p ON r.item_type = 'prompt' AND p.id = r.item_id
         LEFT JOIN answers a ON r.item_type = 'answer' AND a.id = r.item_id
        GROUP BY r.item_type, r.item_id
        ORDER BY reports DESC, last DESC`,
    )
    .all() as Array<{ type: string; id: number; reports: number; text: string | null; last: number }>;
  if (rows.length === 0) {
    console.log('Nothing has been reported.');
    return;
  }
  for (const row of rows) {
    const hidden = row.reports >= 3 ? ' HIDDEN' : '';
    console.log(`${row.type} ${row.id}  ${row.reports} report(s)${hidden}  ${when(row.last)}  ${preview(row.text ?? '(deleted)')}`);
  }
}

function listFlags(): void {
  const rows = listFlagged(db);
  if (rows.length === 0) {
    console.log('Nothing is flagged.');
    return;
  }
  for (const row of rows) {
    console.log(`${row.type} ${row.id}  maybe ${row.kind} (${Number(row.score).toFixed(1)} of 2)  ${when(row.at)}  ${preview(row.text)}`);
  }
  console.log('Still on the wall. Either: remove <prompt|answer> <id>, or: looks-fine <prompt|answer> <id>');
}

function looksFine(): void {
  const { itemType, itemId } = parseItem();
  console.log(
    clearFlag(db, itemType, itemId, Date.now()) ? `${itemType} ${itemId} is off the list. Nothing changed on the wall.` : `${itemType} ${itemId} is not flagged.`,
  );
}

function listTableReports(): void {
  const rows = db
    .prepare(
      `SELECT s.id AS seatId, s.table_id AS tableId, s.user_id AS ownerId, s.country AS country,
              s.answer_body AS answer, u.display_name AS ownerName,
              (SELECT o.overlap_json FROM table_seats o WHERE o.table_id = s.table_id AND o.id <> s.id) AS shown,
              COUNT(*) AS reports, MAX(r.created_at) AS last
         FROM reports r
         JOIN table_seats s ON s.id = r.item_id
         JOIN tables t ON t.id = s.table_id
         LEFT JOIN users u ON u.id = s.user_id
        WHERE r.item_type = ?
        GROUP BY s.id
        ORDER BY reports DESC, last DESC`,
    )
    .all(TABLE_SEAT_REPORT_ITEM_TYPE) as Array<{
    seatId: number;
    tableId: string;
    ownerId: string;
    country: string;
    answer: string | null;
    ownerName: string | null;
    /** At a nightly drop: the map quotes the reporter was shown. */
    shown: string | null;
    reports: number;
    last: number;
  }>;
  if (rows.length === 0) {
    console.log('No table reports.');
    return;
  }
  const blockedRows = db
    .prepare(
      `SELECT s.user_id AS ownerId, COUNT(DISTINCT r.user_id) AS reporters
         FROM reports r
         JOIN table_seats s ON s.id = r.item_id
        WHERE r.item_type IN (?, ?)
        GROUP BY s.user_id
       HAVING COUNT(DISTINCT r.user_id) >= ?`,
    )
    .all(TABLE_SEAT_REPORT_ITEM_TYPE, ROOM_SEAT_REPORT_ITEM_TYPE, TABLE_REPORT_BLOCK_THRESHOLD) as Array<{
    ownerId: string;
  }>;
  const blockedOwners = new Set(blockedRows.map((row) => row.ownerId));
  for (const row of rows) {
    const owner = row.ownerName ? `${row.ownerName} (${row.ownerId})` : row.ownerId;
    const blocked = blockedOwners.has(row.ownerId) ? '  BLOCKED' : '';
    console.log(
      `table_seat ${row.seatId}  table ${row.tableId}  ${owner}  ${row.country}  ${row.reports} report(s)${blocked}  ${when(row.last)}  ${preview(row.answer ?? '(no answer)')}`,
    );
    if (row.shown) {
      const { shared, theirMystery } = JSON.parse(row.shown) as OverlapView;
      const quotes = [...shared.map((item) => item.theirs), theirMystery].filter((quote) => quote !== null);
      console.log(`    map quotes shown: ${quotes.map((quote) => `“${quote}”`).join(', ')}`);
    }
  }
}

/** Reported rooms (spec 007). Messages of reported rooms are kept for this; others are purged 7 days after closing. */
function listRoomReports(): void {
  const rows = db
    .prepare(
      `SELECT r.id AS roomId, s.user_id AS reportedId, u.display_name AS reportedName, s.country AS country,
              COUNT(*) AS reports, MAX(rep.created_at) AS last
         FROM reports rep
         JOIN table_seats s ON s.id = rep.item_id
         JOIN rooms r ON r.table_id = s.table_id
         LEFT JOIN users u ON u.id = s.user_id
        WHERE rep.item_type = ?
        GROUP BY r.id, s.user_id
        ORDER BY last DESC`,
    )
    .all(ROOM_SEAT_REPORT_ITEM_TYPE) as Array<{
    roomId: string;
    reportedId: string;
    reportedName: string | null;
    country: string;
    reports: number;
    last: number;
  }>;
  if (rows.length === 0) {
    console.log('No room reports.');
    return;
  }
  const messagesFor = db.prepare(
    `SELECT user_id AS userId, body, created_at AS at FROM (
       SELECT user_id, body, created_at, id FROM room_messages WHERE room_id = ? ORDER BY id DESC LIMIT 50
     ) ORDER BY id ASC`,
  );
  for (const row of rows) {
    const who = row.reportedName ? `${row.reportedName} (${row.reportedId})` : row.reportedId;
    console.log(`room ${row.roomId}  reported: ${who}  ${row.country}  ${row.reports} report(s)  ${when(row.last)}`);
    const messages = messagesFor.all(row.roomId) as Array<{ userId: string; body: string; at: number }>;
    for (const message of messages) {
      const mark = message.userId === row.reportedId ? 'REPORTED' : 'reporter';
      console.log(`    ${when(message.at)}  ${mark}: ${preview(message.body)}`);
    }
  }
}

function listRecent(): void {
  const count = Math.min(200, Math.max(1, Number(args[0]) || 20));
  const rows = db
    .prepare(
      `SELECT 'prompt' AS type, id, text, anonymous, created_at FROM prompts
       UNION ALL
       SELECT 'answer' AS type, id, text, anonymous, created_at FROM answers
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(count) as Array<{ type: string; id: number; text: string; anonymous: number; created_at: number }>;
  for (const row of rows) {
    const anon = row.anonymous ? ' (anon)' : '';
    console.log(`${row.type} ${row.id}${anon}  ${when(row.created_at)}  ${preview(row.text)}`);
  }
}

function remove(): void {
  const { itemType, itemId } = parseItem();
  if (!itemExists(itemType, itemId)) {
    console.error(`${itemType} ${itemId} not found.`);
    process.exit(1);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (itemType === 'prompt') {
      db.prepare(
        `DELETE FROM reports WHERE item_type = 'answer' AND item_id IN (SELECT id FROM answers WHERE prompt_id = ?)`,
      ).run(itemId);
      const answers = db.prepare('DELETE FROM answers WHERE prompt_id = ?').run(itemId);
      db.prepare(`DELETE FROM reports WHERE item_type = 'prompt' AND item_id = ?`).run(itemId);
      db.prepare('DELETE FROM prompts WHERE id = ?').run(itemId);
      console.log(`Removed prompt ${itemId} and ${answers.changes} answer(s).`);
    } else {
      db.prepare(`DELETE FROM reports WHERE item_type = 'answer' AND item_id = ?`).run(itemId);
      db.prepare('DELETE FROM answers WHERE id = ?').run(itemId);
      console.log(`Removed answer ${itemId}.`);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function restore(): void {
  const { itemType, itemId } = parseItem();
  if (!itemExists(itemType, itemId)) {
    console.error(`${itemType} ${itemId} not found.`);
    process.exit(1);
  }
  const cleared = db.prepare('DELETE FROM reports WHERE item_type = ? AND item_id = ?').run(itemType, itemId);
  console.log(`Cleared ${cleared.changes} report(s) on ${itemType} ${itemId}; it shows on the wall again.`);
}

interface MemberRow {
  id: string;
  name: string | null;
  invitedBy: string | null;
  inviterName: string | null;
  banned: number | null;
  createdAt: number;
}

function memberRow(userId: string): MemberRow | undefined {
  return db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.invited_by AS invitedBy, i.display_name AS inviterName,
              u.banned_at AS banned, u.created_at AS createdAt
         FROM users u LEFT JOIN users i ON i.id = u.invited_by WHERE u.id = ?`,
    )
    .get(userId) as MemberRow | undefined;
}

function describe(row: MemberRow): string {
  const inviter = row.invitedBy ? `invited by ${row.inviterName ?? 'Someone'} (${row.invitedBy})` : 'operator invite / pre-launch';
  return `${row.name ?? '(no name)'}  ${row.id}  ${inviter}${row.banned ? '  BANNED' : ''}`;
}

function requireUser(): MemberRow {
  const userId = args[0];
  const row = userId ? memberRow(userId) : undefined;
  if (!row) {
    console.error(userId ? `No user ${userId}.` : 'Expected a user id (find one with: who prompt <id>).');
    process.exit(1);
  }
  return row;
}

function invite(): void {
  const count = Math.min(100, Math.max(1, Number(args[0]) || 1));
  for (const code of createRootInvites(db, count, Date.now())) {
    console.log(`${appOrigin}/join/${code}`);
  }
}

function group(): void {
  const label = args[0]?.trim();
  if (!label) {
    console.error('Expected: group <label> [maxUses] [hours]');
    process.exit(1);
  }
  const maxUses = args[1] === undefined ? 30 : Number(args[1]);
  if (!Number.isInteger(maxUses) || maxUses < 1) {
    console.error('maxUses must be a whole number of at least 1.');
    process.exit(1);
  }
  const hours = args[2] === undefined ? 48 : Number(args[2]);
  if (!Number.isFinite(hours) || hours < 0) {
    console.error('hours must be a non-negative number (0 means no expiry).');
    process.exit(1);
  }
  const now = Date.now();
  const expiresAt = hours > 0 ? now + hours * 60 * 60_000 : null;
  const code = createGroupInvite(db, { label, maxUses, expiresAt }, now);
  console.log(`${appOrigin}/join/${code}`);
}

function listGroups(): void {
  const invites = listGroupInvites(db);
  if (invites.length === 0) {
    console.log('No group invites.');
    return;
  }
  for (const invite of invites) {
    const expiry = invite.expiresAt === null ? 'no expiry' : `expires ${when(invite.expiresAt)}`;
    const revoked = invite.revokedAt === null ? 'active' : `revoked ${when(invite.revokedAt)}`;
    console.log(`${invite.code}  ${invite.label}  ${invite.uses}/${invite.maxUses}  ${expiry}  ${revoked}`);
  }
}

function revokeGroup(): void {
  const code = normalizeInviteCode(args[0]);
  if (!code) {
    console.error('Expected: revoke-group <code>');
    process.exit(1);
  }
  if (!revokeGroupInvite(db, code, Date.now())) {
    console.error(`No active group invite ${code}.`);
    process.exit(1);
  }
  console.log(`Revoked group invite ${code}.`);
}

function banGroup(): void {
  const code = normalizeInviteCode(args[0]);
  if (!code) {
    console.error('Expected: ban-group <code>');
    process.exit(1);
  }
  const banned = banGroupMembers(db, code, Date.now());
  console.log(`Banned ${banned} account(s) from group ${code}.`);
}

function who(): void {
  const { itemType, itemId } = parseItem();
  const table = itemType === 'prompt' ? 'prompts' : 'answers';
  const item = db.prepare(`SELECT user_id AS userId, anonymous, text FROM ${table} WHERE id = ?`).get(itemId) as
    | { userId: string; anonymous: number; text: string }
    | undefined;
  if (!item) {
    console.error(`${itemType} ${itemId} not found.`);
    process.exit(1);
  }
  const row = memberRow(item.userId);
  console.log(`${itemType} ${itemId}${item.anonymous ? ' (posted anonymously)' : ''}: ${preview(item.text)}`);
  console.log(row ? describe(row) : item.userId);
}

function user(): void {
  const row = requireUser();
  console.log(describe(row));
  console.log(`joined ${when(row.createdAt)}`);
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM prompts WHERE user_id = ?) AS prompts,
              (SELECT COUNT(*) FROM answers WHERE user_id = ?) AS answers`,
    )
    .get(row.id, row.id) as { prompts: number; answers: number };
  console.log(`${counts.prompts} prompt(s), ${counts.answers} answer(s)`);
  const branch = inviteBranch(db, row.id);
  console.log(branch.length === 0 ? 'invited nobody who joined' : `invited (directly or further down): ${branch.length}`);
  for (const id of branch) {
    const member = memberRow(id);
    if (member) {
      console.log(`  ${describe(member)}`);
    }
  }
}

function ban(): void {
  const row = requireUser();
  const withBranch = args.includes('--branch');
  const targets = [row.id, ...(withBranch ? inviteBranch(db, row.id) : [])];
  let banned = 0;
  for (const id of targets) {
    if (banUser(db, id, Date.now())) {
      banned += 1;
    }
  }
  console.log(`Banned ${banned} account(s). They are signed out and their unused invites stop working.`);
  console.log('Their posts stay up; remove them with: remove prompt|answer <id> (see recent / who).');
}

function unban(): void {
  const row = requireUser();
  unbanUser(db, row.id);
  console.log(`Unbanned ${row.name ?? row.id}. They can sign in with their passkey again.`);
}

function stats(): void {
  const rawDays = args[0];
  const days = rawDays === undefined ? undefined : Number(rawDays);
  if (days !== undefined && (!Number.isFinite(days) || days <= 0)) {
    console.error('Expected: stats [days] where days is a positive number.');
    process.exit(1);
  }
  const result = growthStats(db, { now: Date.now(), sinceDays: days });
  const rows: Array<[string, string]> = [
    ['members', String(result.members)],
    ['membersActive', String(result.membersActive)],
    ['invitesIssued', String(result.invitesIssued)],
    ['invitesUsed', String(result.invitesUsed)],
    ['inviteUseRate', result.inviteUseRate.toFixed(3)],
    ['invitedMembers', String(result.invitedMembers)],
    ['invitedActivated', String(result.invitedActivated)],
    ['activationRate', result.activationRate.toFixed(3)],
    ['viralCoefficient', result.viralCoefficient.toFixed(2)],
    ['prompts', String(result.prompts)],
    ['answers', String(result.answers)],
    ['answersPerPrompt', result.answersPerPrompt.toFixed(2)],
    ['unansweredPromptShare', result.unansweredPromptShare.toFixed(3)],
    [
      'medianMinutesToFirstAnswer',
      result.medianMinutesToFirstAnswer === null ? 'n/a' : result.medianMinutesToFirstAnswer.toFixed(1),
    ],
    [
      'topInviters (activated/invited)',
      result.topInviters.length === 0
        ? 'none'
        : result.topInviters
            .map((row) => `${row.displayName ?? row.userId} ${row.activated}/${row.invited}`)
            .join(', '),
    ],
  ];
  const width = Math.max(...rows.map(([label]) => label.length));
  for (const [label, value] of rows) {
    console.log(`${label.padEnd(width)}  ${value}`);
  }
  console.log(
    result.viralCoefficient >= 1
      ? 'viral coefficient >= 1: self-sustaining'
      : 'below 1: still needs hand-recruiting',
  );
}

function exportMember(): void {
  const row = requireUser();
  const data = exportAccount(db, row.id, Date.now(), { encryptionKey: process.env.WAITLIST_ENCRYPTION_KEY });
  if (!data) {
    console.error(`${row.id} has already been deleted.`);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(data, null, 2));
}

function eraseMember(): void {
  const row = requireUser();
  if (!args.includes('--yes')) {
    console.log(`This permanently deletes ${describe(row)} and everything they wrote, including answers under their prompts.`);
    console.log(`To go ahead: npm run moderate -- erase ${row.id} --yes`);
    return;
  }
  console.log(deleteAccount(db, row.id, Date.now()) ? `Deleted ${row.id}.` : `${row.id} was already deleted.`);
}

function waitlistStatus(): void {
  const summary = getWaitlistSummary(db);
  console.log(
    `Waitlist: ${summary.pending} pending, ${summary.invited} invited, ${summary.joined} joined, ${summary.expired} expired, ${summary.suppressed} suppressed`,
  );
}

async function runDrip(): Promise<void> {
  const count = args[0] !== undefined ? parseDripBatchSize(args[0]) : parseDripBatchSize(process.env.WAITLIST_DRIP_BATCH_SIZE);
  const inviteExpiryMs = parseInviteExpiryDays(process.env.WAITLIST_INVITE_EXPIRY_DAYS) * 24 * 60 * 60_000;
  const result = await dispatchWaitlistDrip(db, {
    batchSize: count,
    appOrigin,
    emailSender: createEmailSenderFromEnv(process.env),
    inviteExpiryMs,
    encryptionKey: process.env.WAITLIST_ENCRYPTION_KEY,
  });
  console.log(
    `Drip complete: ${result.invitedCount} invited, ${result.bouncedCount} bounced, ${result.failedCount} failed, ${result.expiredCount} expired.`,
  );
}

function suppressEmail(): void {
  const email = args[0];
  if (!email) {
    console.error('Expected an email address.');
    process.exit(1);
  }
  const rawReason = args[1];
  const reason: SuppressionReason =
    rawReason === 'bounce' || rawReason === 'unsubscribe' ? rawReason : 'manual';
  suppressWaitlistByEmail(db, email, reason, Date.now(), {
    encryptionKey: process.env.WAITLIST_ENCRYPTION_KEY,
  });
  console.log(`Suppressed ${email.trim().toLowerCase()} (${reason}). Future drip runs will skip it.`);
}

async function main(): Promise<void> {
  switch (command) {
    case 'reported':
      listReported();
      break;
    case 'flagged':
      listFlags();
      break;
    case 'looks-fine':
      looksFine();
      break;
    case 'recent':
      listRecent();
      break;
    case 'remove':
      remove();
      break;
    case 'restore':
      restore();
      break;
    case 'invite':
      invite();
      break;
    case 'group':
      group();
      break;
    case 'groups':
      listGroups();
      break;
    case 'revoke-group':
      revokeGroup();
      break;
    case 'ban-group':
      banGroup();
      break;
    case 'who':
      who();
      break;
    case 'user':
      user();
      break;
    case 'ban':
      ban();
      break;
    case 'unban':
      unban();
      break;
    case 'export':
      exportMember();
      break;
    case 'erase':
      eraseMember();
      break;
    case 'waitlist':
      waitlistStatus();
      break;
    case 'stats':
      stats();
      break;
    case 'drip':
      await runDrip();
      break;
    case 'suppress':
      suppressEmail();
      break;
    case 'table-reports':
      listTableReports();
      break;
    case 'room-reports':
      listRoomReports();
      break;
    default:
      console.log(
        [
          'Usage: npm run moderate -- reported | flagged | looks-fine <prompt|answer> <id> | recent [count] | remove <prompt|answer> <id> | restore <prompt|answer> <id>',
          '                          invite [count] | group <label> [maxUses] [hours] | groups | revoke-group <code> | ban-group <code>',
          '                          who <prompt|answer> <id> | user <userId> | ban <userId> [--branch] | unban <userId>',
          '                          export <userId> | erase <userId> --yes',
          '                          waitlist | stats [days] | drip [count] | suppress <email> [reason] | table-reports | room-reports',
        ].join('\n'),
      );
      process.exitCode = command ? 1 : 0;
  }
}

try {
  await main();
} finally {
  db.close();
}
