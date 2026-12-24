import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/server/db/client";
import { TEST_DATABASE_URL } from "./helpers/test-env";
import { assertTestDatabase } from "./helpers/truncate";

export default async function setup() {
  const db = createDb(TEST_DATABASE_URL);
  try {
    await assertTestDatabase(db.$client, "test");
    await migrate(db, { migrationsFolder: "src/server/db/migrations" });
  } finally {
    await db.$client.end();
  }
}
