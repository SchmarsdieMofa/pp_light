import { eq, isNull, lte, or, sql } from "drizzle-orm";
import type { DB } from "@/server/db/client";
import { loginAttempts } from "@/server/db/schema";

export const LOGIN_LIMITS = {
  /** failures per e-mail before the account is locked */
  email: 5,
  /** failures per client IP (across accounts) before that IP is locked */
  ip: 20,
  windowMinutes: 15,
  lockMinutes: 15,
} as const;

export const emailKey = (email: string) => `email:${email}`;
export const ipKey = (ip: string) => `ip:${ip}`;

/** Seconds until the first locked key unlocks, or 0 if none is locked. */
export async function lockedFor(db: DB, keys: string[], now: Date): Promise<number> {
  let longest = 0;
  for (const key of keys) {
    const [row] = await db.select().from(loginAttempts).where(eq(loginAttempts.key, key)).limit(1);
    if (row?.lockedUntil && row.lockedUntil > now) {
      longest = Math.max(longest, Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000));
    }
  }
  return longest;
}

/**
 * Counts a failure and locks the key once the threshold is reached. `updatedAt` marks the start of the window: it runs
 * from the first failure, so occasional typos of many people behind one IP never add up. Atomic; false means the key
 * was locked already and nothing was counted.
 */
export async function recordFailure(db: DB, key: string, threshold: number, now: Date): Promise<boolean> {
  const windowStart = new Date(now.getTime() - LOGIN_LIMITS.windowMinutes * 60_000);
  const lockUntil = new Date(now.getTime() + LOGIN_LIMITS.lockMinutes * 60_000);
  const expired = sql`${loginAttempts.updatedAt} < ${windowStart}`;
  const failures = sql`case when ${expired} then 1 else ${loginAttempts.failures} + 1 end`;
  const counted = await db
    .insert(loginAttempts)
    .values({ key, failures: 1, updatedAt: now, lockedUntil: threshold <= 1 ? lockUntil : null })
    .onConflictDoUpdate({
      target: loginAttempts.key,
      set: {
        failures,
        lockedUntil: sql`case when (${failures}) >= ${threshold} then ${lockUntil}::timestamptz else null end`,
        updatedAt: sql`case when ${expired} then ${now}::timestamptz else ${loginAttempts.updatedAt} end`,
      },
      setWhere: or(isNull(loginAttempts.lockedUntil), lte(loginAttempts.lockedUntil, now)),
    })
    .returning({ key: loginAttempts.key });
  return counted.length > 0;
}

/** Takes back one counted attempt that turned out fine, together with the lock if only this attempt had caused it. */
export async function forgiveAttempt(db: DB, key: string, threshold: number): Promise<void> {
  const failures = sql`greatest(${loginAttempts.failures} - 1, 0)`;
  await db
    .update(loginAttempts)
    .set({ failures, lockedUntil: sql`case when ${failures} >= ${threshold} then ${loginAttempts.lockedUntil} else null end` })
    .where(eq(loginAttempts.key, key));
}

export async function clearFailures(db: DB, key: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, key));
}
