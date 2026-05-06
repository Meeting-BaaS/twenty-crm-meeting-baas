import { open, readFile, rename, rm, writeFile } from 'fs/promises';

const LOCK_TTL_MS = 2 * 60 * 1000;

export type EventScheduleLock = {
  release: () => Promise<void>;
};

const sanitizeKey = (value: string): string =>
  value.replace(/[^a-zA-Z0-9_-]/g, '_');

const getLockPath = (calendarEventId: string): string =>
  `/tmp/meeting-baas-schedule-${sanitizeKey(calendarEventId)}.lock`;

export const tryAcquireEventScheduleLock = async (
  calendarEventId: string,
): Promise<EventScheduleLock | null> => {
  const lockPath = getLockPath(calendarEventId);
  const now = Date.now();
  const lockContent = JSON.stringify({ createdAt: now, pid: process.pid });

  try {
    const handle = await open(lockPath, 'wx');
    await handle.writeFile(lockContent);
    await handle.close();

    return {
      release: async () => {
        await rm(lockPath, { force: true }).catch(() => undefined);
      },
    };
  } catch (error) {
    const code =
      typeof error === 'object' && error && 'code' in error
        ? String(error.code)
        : '';
    if (code !== 'EEXIST') {
      throw error;
    }
  }

  try {
    const raw = await readFile(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as { createdAt?: number };
    const createdAt = typeof parsed.createdAt === 'number' ? parsed.createdAt : 0;
    if (now - createdAt <= LOCK_TTL_MS) {
      return null;
    }
  } catch {
    // Corrupt/missing lock file — treat as stale.
  }

  const tempPath = `${lockPath}.${process.pid}`;
  try {
    await writeFile(tempPath, lockContent);
    await rename(tempPath, lockPath);

    const check = await readFile(lockPath, 'utf8');
    const parsed = JSON.parse(check) as { pid?: number };
    if (parsed.pid !== process.pid) {
      return null;
    }

    return {
      release: async () => {
        await rm(lockPath, { force: true }).catch(() => undefined);
      },
    };
  } catch {
    await rm(tempPath, { force: true }).catch(() => undefined);
    return null;
  }
};
