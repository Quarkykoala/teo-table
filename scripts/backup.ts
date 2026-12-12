/**
 * Create a consistent SQLite backup using VACUUM INTO while the server is running.
 *
 *   npm run backup                       writes a timestamped backup next to DATABASE_PATH
 *   npm run backup -- /data/backup.db    writes to an explicit destination path
 *
 * Uses DATABASE_PATH (default data/wall.db) and honors SQLITE_BUSY_TIMEOUT_MS.
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/server/db.ts';

function defaultBackupPath(sourcePath: string, now = new Date()): string {
  const resolved = path.resolve(sourcePath);
  const dir = path.dirname(resolved);
  const ext = path.extname(resolved) || '.db';
  const base = path.basename(resolved, path.extname(resolved));
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return path.join(dir, `${base}-backup-${stamp}${ext}`);
}

export function validateBackupDestination(sourcePath: string, destinationPath: string): string {
  const trimmed = destinationPath.trim();
  if (!trimmed) {
    throw new Error('Backup destination path must not be empty.');
  }
  if (trimmed.includes('\0')) {
    throw new Error('Backup destination path must not contain NUL bytes.');
  }
  if (trimmed.startsWith(':')) {
    throw new Error('Backup destination path must be a filesystem path.');
  }

  const resolvedSource = path.resolve(sourcePath);
  const resolvedDest = path.resolve(trimmed);
  if (resolvedDest === resolvedSource) {
    throw new Error('Backup destination path must differ from DATABASE_PATH.');
  }
  if (fs.existsSync(resolvedDest)) {
    throw new Error(`Backup destination already exists: ${resolvedDest}`);
  }
  return resolvedDest;
}

export function backupDatabase(sourcePath: string, destinationPath?: string): string {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`No database at ${sourcePath}. Set DATABASE_PATH.`);
  }

  const target = destinationPath ?? defaultBackupPath(sourcePath);
  const resolvedDest = validateBackupDestination(sourcePath, target);
  fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });

  const db = openDatabase(sourcePath);
  try {
    db.prepare('VACUUM INTO ?').run(resolvedDest);
  } finally {
    db.close();
  }

  return resolvedDest;
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
}

if (isMainModule()) {
  const databasePath = process.env.DATABASE_PATH || 'data/wall.db';
  const destinationArg = process.argv[2];
  try {
    const outputPath = backupDatabase(databasePath, destinationArg);
    console.log(`Backed up ${databasePath} to ${outputPath}`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  }
}
