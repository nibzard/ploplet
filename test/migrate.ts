// ABOUTME: Applies every D1 migration to the test database, in file order.
// ABOUTME: Each worker test file starts from the full current schema.
import { env } from "cloudflare:test";

const migrations = import.meta.glob("../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export async function migrate() {
  for (const name of Object.keys(migrations).sort())
    for (const statement of migrations[name].split(";"))
      if (statement.replace(/--.*/g, "").trim())
        await env.DB.prepare(statement).run();
}
