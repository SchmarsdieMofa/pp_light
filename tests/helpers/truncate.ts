import type { Pool } from "pg";

type Suite = "test" | "e2e";

/** Check the actual connection, including overrides in the PostgreSQL URL. */
export async function assertTestDatabase(pool: Pool, suite: Suite): Promise<void> {
  const { rows } = await pool.query<{ name: string }>("select current_database() as name");
  if (!rows[0]?.name.endsWith(`_${suite}`)) {
    throw new Error(`Test abgebrochen. Der Datenbankname muss auf _${suite} enden, da die Tests alle Tabellen leeren.`);
  }
}

export async function truncateAll(pool: Pool, suite: Suite): Promise<void> {
  await assertTestDatabase(pool, suite);
  const { rows } = await pool.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public'",
  );
  if (rows.length === 0) return;
  const tables = rows.map((r) => `public."${r.tablename.replaceAll('"', '""')}"`).join(", ");
  await pool.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}
