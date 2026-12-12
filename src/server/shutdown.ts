import type { Server } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;

export interface ShutdownOptions {
  server: Pick<Server, 'close' | 'closeIdleConnections' | 'closeAllConnections'>;
  db: Pick<DatabaseSync, 'close'>;
  timeoutMs?: number;
  exit?: (code: number) => void;
  log?: (message: string) => void;
}

export function createShutdownHandler(options: ShutdownOptions): (signal: string) => void {
  const {
    server,
    db,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    exit = (code: number) => process.exit(code),
    log = (message: string) => console.log(message),
  } = options;

  let shuttingDown = false;
  let dbClosed = false;
  let exited = false;

  const closeDbOnce = (): void => {
    if (dbClosed) {
      return;
    }
    dbClosed = true;
    db.close();
  };

  return (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    log(`${signal} received, closing.`);

    let forceTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (): void => {
      if (forceTimer !== undefined) {
        clearTimeout(forceTimer);
        forceTimer = undefined;
      }
      closeDbOnce();
      if (!exited) {
        exited = true;
        exit(0);
      }
    };

    server.close(finish);
    server.closeIdleConnections();

    // Do not hang forever on active connections; force-close sockets and still close SQLite cleanly.
    forceTimer = setTimeout(() => {
      server.closeAllConnections();
      finish();
    }, timeoutMs);
    forceTimer.unref();
  };
}
