import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface UserRow {
  id: string;
  display_name: string | null;
  created_at: number;
}

export function createUserId(): string {
  return randomUUID();
}

export function getUser(db: DatabaseSync, userId: string): UserRow | null {
  const row = db
    .prepare('SELECT id, display_name, created_at FROM users WHERE id = ?')
    .get(userId) as unknown as UserRow | undefined;
  return row ?? null;
}

export function ensureUser(db: DatabaseSync, userId: string, now: number): UserRow {
  db.prepare('INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, NULL, ?)').run(
    userId,
    now,
  );
  return getUser(db, userId) ?? { id: userId, display_name: null, created_at: now };
}

export function setDisplayName(
  db: DatabaseSync,
  userId: string,
  displayName: string,
  now: number,
): UserRow {
  db.prepare(
    `INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`,
  ).run(userId, displayName, now);
  return getUser(db, userId) ?? { id: userId, display_name: displayName, created_at: now };
}

export function getDisplayName(db: DatabaseSync, userId: string): string | null {
  return getUser(db, userId)?.display_name ?? null;
}

export function getCountry(db: DatabaseSync, userId: string): string | null {
  const row = db
    .prepare('SELECT country FROM users WHERE id = ?')
    .get(userId) as unknown as { country: string | null } | undefined;
  return row?.country ?? null;
}

export function setCountry(db: DatabaseSync, userId: string, country: string | null): void {
  db.prepare('UPDATE users SET country = ? WHERE id = ?').run(country, userId);
}

export function authorName(anonymous: boolean, displayName: string | null): string {
  if (anonymous) {
    return 'Anonymous';
  }
  const trimmed = (displayName ?? '').trim();
  return trimmed.length > 0 ? trimmed : 'Someone';
}
