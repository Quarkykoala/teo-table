/** Runtime hardening: SQLite busy_timeout, health readiness, graceful shutdown, moderation & backup. */

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { backupDatabase } from '../../scripts/backup.ts';
import { createRootInvites, newUserId, registerAccount } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase, DEFAULT_BUSY_TIMEOUT_MS, parseBusyTimeoutMs } from './db.ts';
import { fakePasskeys } from './fakePasskeys.ts';
import { createShutdownHandler } from './shutdown.ts';
import { createPrompt } from './wall.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twotable-runtime-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function pragmaBusyTimeout(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
  return Number(row.timeout);
}

test('createDatabase sets PRAGMA busy_timeout to 5000 by default and respects SQLITE_BUSY_TIMEOUT_MS', () => {
  const previous = process.env.SQLITE_BUSY_TIMEOUT_MS;
  try {
    delete process.env.SQLITE_BUSY_TIMEOUT_MS;
    const defaultDb = createDatabase(':memory:');
    try {
      assert.equal(pragmaBusyTimeout(defaultDb), DEFAULT_BUSY_TIMEOUT_MS);
      assert.equal(pragmaBusyTimeout(defaultDb), 5_000);
    } finally {
      defaultDb.close();
    }

    process.env.SQLITE_BUSY_TIMEOUT_MS = '2500';
    const customDb = createDatabase(':memory:');
    try {
      assert.equal(pragmaBusyTimeout(customDb), 2_500);
    } finally {
      customDb.close();
    }

    assert.equal(parseBusyTimeoutMs('0'), 0);
    assert.equal(parseBusyTimeoutMs('-10'), 5_000);
    assert.equal(parseBusyTimeoutMs('not-a-number'), 5_000);
    assert.equal(parseBusyTimeoutMs('12.5'), 5_000);
  } finally {
    if (previous === undefined) {
      delete process.env.SQLITE_BUSY_TIMEOUT_MS;
    } else {
      process.env.SQLITE_BUSY_TIMEOUT_MS = previous;
    }
  }
});

test('two DatabaseSync handles on a WAL file wait on busy_timeout and succeed without ERR_SQLITE_ERROR', async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, 'concurrent.db');
    const db1 = createDatabase(dbPath);
    try {
      // Hold a write lock in a child process using createDatabase (WAL + busy_timeout) for 200ms.
      const holderCode = `
        import { createDatabase } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/db.ts'))};
        const db = createDatabase(${JSON.stringify(dbPath)});
        db.exec('BEGIN IMMEDIATE');
        db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('holder-user', 'Holder', Date.now());
        process.stdout.write('LOCKED\\n');
        const buf = new Int32Array(new SharedArrayBuffer(4));
        Atomics.wait(buf, 0, 0, 200);
        db.exec('COMMIT');
        db.close();
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', holderCode], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const childExit = once(child, 'exit');

      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      await new Promise<void>((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString();
          if (out.includes('LOCKED')) {
            resolve();
          }
        });
        child.on('exit', (code) => {
          if (!out.includes('LOCKED')) {
            reject(new Error(`Lock holder exited early with code ${code}: ${stderr}`));
          }
        });
      });

      const startedAt = Date.now();
      db1.exec('BEGIN IMMEDIATE');
      db1.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('waiter-user', 'Waiter', Date.now());
      db1.exec('COMMIT');
      const elapsedMs = Date.now() - startedAt;

      const [exitCode] = (await childExit) as [number | null];
      assert.equal(exitCode, 0, `Lock holder failed: ${stderr}`);
      assert.ok(elapsedMs >= 100, `Expected writer to wait for lock release, elapsed=${elapsedMs}ms`);

      const count = (db1.prepare('SELECT COUNT(*) AS n FROM users WHERE id IN (?, ?)').get('holder-user', 'waiter-user') as { n: number }).n;
      assert.equal(count, 2);
    } finally {
      db1.close();
    }
  });
});

test('scripts/moderate.ts remove succeeds while a concurrent registerAccount write completes', async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, 'moderate-concurrent.db');
    const db = createDatabase(dbPath);
    try {
      const [invite1, invite2] = createRootInvites(db, 2, Date.now());
      const authorId = newUserId();
      const joined = registerAccount(
        db,
        {
          userId: authorId,
          displayName: 'Author',
          inviteCode: invite1,
          credential: { id: 'cred-author', publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: [] },
        },
        Date.now(),
      );
      assert.equal(joined, true);

      const prompt = createPrompt(
        db,
        { userId: authorId, text: 'Prompt to remove during write contention', anonymous: false, composeMs: 3_000, keystrokes: 30, spokenMs: 0, spokenChars: 0 },
        Date.now(),
      );

      // Hold a write lock briefly and then run registerAccount in a child process while moderate.ts removes the prompt.
      const writerCode = `
        import { registerAccount, newUserId } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/accounts.ts'))};
        import { createDatabase } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/db.ts'))};
        const db = createDatabase(${JSON.stringify(dbPath)});
        db.exec('BEGIN IMMEDIATE');
        process.stdout.write('LOCKED\\n');
        const buf = new Int32Array(new SharedArrayBuffer(4));
        Atomics.wait(buf, 0, 0, 200);
        db.exec('COMMIT');
        const ok = registerAccount(
          db,
          {
            userId: newUserId(),
            displayName: 'Concurrent Joiner',
            inviteCode: ${JSON.stringify(invite2)},
            credential: { id: 'cred-joiner', publicKey: new Uint8Array([4, 5, 6]), counter: 0, transports: [] },
          },
          Date.now(),
        );
        if (!ok) {
          throw new Error('registerAccount returned false');
        }
        db.close();
      `;

      const writer = spawn(process.execPath, ['--input-type=module', '-e', writerCode], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const writerExit = once(writer, 'exit');
      let writerStderr = '';
      writer.stderr.on('data', (chunk: Buffer) => {
        writerStderr += chunk.toString();
      });

      await new Promise<void>((resolve, reject) => {
        let out = '';
        writer.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString();
          if (out.includes('LOCKED')) {
            resolve();
          }
        });
        writer.on('exit', (code) => {
          if (!out.includes('LOCKED')) {
            reject(new Error(`Writer exited early (${code}): ${writerStderr}`));
          }
        });
      });

      const moderateResult = await execFileAsync(
        process.execPath,
        [path.join(REPO_ROOT, 'scripts/moderate.ts'), 'remove', 'prompt', String(prompt.id)],
        {
          cwd: REPO_ROOT,
          env: { ...process.env, DATABASE_PATH: dbPath },
        },
      );

      const [writerCodeExit] = (await writerExit) as [number | null];
      assert.equal(writerCodeExit, 0, `Concurrent writer failed: ${writerStderr}`);
      assert.match(moderateResult.stdout, new RegExp(`Removed prompt ${prompt.id}`));

      const remainingPrompt = db.prepare('SELECT id FROM prompts WHERE id = ?').get(prompt.id);
      assert.equal(remainingPrompt, undefined);
      const joiner = db.prepare('SELECT display_name FROM users WHERE display_name = ?').get('Concurrent Joiner') as { display_name: string } | undefined;
      assert.equal(joiner?.display_name, 'Concurrent Joiner');
    } finally {
      db.close();
    }
  });
});

test('GET /api/health returns 200 when SQLite is open and 503 when closed, isolated from session cookies', async () => {
  const db = createDatabase(':memory:');
  const server: Server = createApp({ db, passkeys: fakePasskeys() }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthy = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthy.status, 200);
    assert.deepEqual(await healthy.json(), { ok: true });

    db.close();

    // Send a session cookie as well to prove /api/health bypasses session lookup middleware.
    const unhealthy = await fetch(`${baseUrl}/api/health`, {
      headers: { cookie: 'tt_session=some-token-value' },
    });
    assert.equal(unhealthy.status, 503);
    const body = await unhealthy.json();
    assert.deepEqual(body, { ok: false });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});

test('shutdown handler ignores duplicate signals, closes idle keep-alive sockets, and closes db once', async () => {
  const db = createDatabase(':memory:');
  let dbCloseCalls = 0;
  const trackedDb = {
    close: () => {
      dbCloseCalls += 1;
      db.close();
    },
  };

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { connection: 'keep-alive' });
    res.end('ok');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const agent = new http.Agent({ keepAlive: true });
  await new Promise<void>((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}/`, { agent }, (res) => {
        res.resume();
        res.on('end', () => resolve());
      })
      .on('error', reject);
  });

  const exitCodes: number[] = [];
  let resolveExit!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });

  const shutdown = createShutdownHandler({
    server,
    db: trackedDb,
    timeoutMs: 5_000,
    log: () => {},
    exit: (code) => {
      exitCodes.push(code);
      resolveExit();
    },
  });

  shutdown('SIGTERM');
  shutdown('SIGINT'); // duplicate signal must be ignored
  await exited;
  agent.destroy();

  assert.deepEqual(exitCodes, [0]);
  assert.equal(dbCloseCalls, 1);
  assert.throws(() => db.prepare('SELECT 1').get());
});

test('shutdown handler force-closes stuck active connections on timeout and still closes db once', async () => {
  const db = createDatabase(':memory:');
  let dbCloseCalls = 0;
  const trackedDb = {
    close: () => {
      dbCloseCalls += 1;
      db.close();
    },
  };

  let resolveRequestReceived!: () => void;
  const requestReceived = new Promise<void>((resolve) => {
    resolveRequestReceived = resolve;
  });

  const server = http.createServer((_req, _res) => {
    // Intentionally never end the response to simulate a stuck active socket.
    resolveRequestReceived();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const req = http.get(`http://127.0.0.1:${port}/`);
  req.on('error', () => {
    // Expected when server force-closes the socket.
  });
  await requestReceived;

  const exitCodes: number[] = [];
  let resolveExit!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });

  const shutdown = createShutdownHandler({
    server,
    db: trackedDb,
    timeoutMs: 100,
    log: () => {},
    exit: (code) => {
      exitCodes.push(code);
      resolveExit();
    },
  });

  shutdown('SIGTERM');
  await exited;

  assert.deepEqual(exitCodes, [0]);
  assert.equal(dbCloseCalls, 1);
  assert.throws(() => db.prepare('SELECT 1').get());
});

test('SIGTERM exits cleanly and closes SQLite even with an open HTTP keep-alive connection', async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, 'shutdown.db');
    const serverCode = `
      import http from 'node:http';
      import { createApp } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/app.ts'))};
      import { createDatabase } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/db.ts'))};
      import { createShutdownHandler } from ${JSON.stringify(path.join(REPO_ROOT, 'src/server/shutdown.ts'))};
      const db = createDatabase(${JSON.stringify(dbPath)});
      const app = createApp({ db });
      const server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        process.stdout.write('READY ' + address.port + '\\n');
      });
      const origClose = db.close.bind(db);
      db.close = () => {
        origClose();
        process.stdout.write('DB_CLOSED\\n');
      };
      const shutdown = createShutdownHandler({ server, db });
      process.on('SIGTERM', () => shutdown('SIGTERM'));
    `;

    const child = spawn(process.execPath, ['--input-type=module', '-e', serverCode], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    const port = await new Promise<number>((resolve, reject) => {
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        const match = stdout.match(/READY (\d+)/);
        if (match) {
          resolve(Number(match[1]));
        }
      });
      child.on('exit', (code) => {
        reject(new Error(`Server exited before READY (code=${code}): ${stderr}`));
      });
    });

    // Hold an open keep-alive HTTP connection to the child server.
    const agent = new http.Agent({ keepAlive: true });
    await new Promise<void>((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/api/health`, { agent }, (res) => {
          assert.equal(res.statusCode, 200);
          res.resume();
          res.on('end', () => resolve());
        })
        .on('error', reject);
    });

    const childExit = once(child, 'exit');
    child.kill('SIGTERM');
    const [exitCode, signal] = (await childExit) as [number | null, NodeJS.Signals | null];
    agent.destroy();

    assert.equal(signal, null);
    assert.equal(exitCode, 0, `Child stderr: ${stderr}`);
    assert.match(stdout, /DB_CLOSED/);
  });
});

test('npm run backup produces a valid SQLite backup file while the database is open', async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, 'live.db');
    const backupPath = path.join(dir, 'snapshots', 'live-backup.db');
    const db = createDatabase(dbPath);
    try {
      db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('u1', 'Maya', Date.now());
      createPrompt(
        db,
        { userId: 'u1', text: 'Backed up while open', anonymous: false, composeMs: 4_000, keystrokes: 20, spokenMs: 0, spokenChars: 0 },
        Date.now(),
      );

      // Run `npm run backup -- <backupPath>` while db handle is still open.
      const { stdout } = await execFileAsync('npm', ['run', 'backup', '--', backupPath], {
        cwd: REPO_ROOT,
        env: { ...process.env, DATABASE_PATH: dbPath },
      });
      assert.match(stdout, /Backed up/);
      assert.ok(fs.existsSync(backupPath));

      const restored = new DatabaseSync(backupPath);
      try {
        const integrity = restored.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
        assert.equal(integrity.integrity_check, 'ok');
        const row = restored.prepare('SELECT text FROM prompts WHERE user_id = ?').get('u1') as { text: string } | undefined;
        assert.equal(row?.text, 'Backed up while open');
      } finally {
        restored.close();
      }

      // Destination validation: refusing to overwrite an existing file or same file.
      assert.throws(() => backupDatabase(dbPath, backupPath), /already exists/);
      assert.throws(() => backupDatabase(dbPath, dbPath), /must differ/);
      assert.throws(() => backupDatabase(dbPath, ':memory:'), /filesystem path/);
    } finally {
      db.close();
    }
  });
});
