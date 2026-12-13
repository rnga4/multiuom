import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";
import type { DB, Role } from "./schema.js";

export type { Role };

const { APP_DB_PASSWORD, DB_PORT = "5432", DB_HOST = "127.0.0.1", POSTGRES_DB = "multiuom" } = process.env;
if (!APP_DB_PASSWORD) throw new Error("APP_DB_PASSWORD belum di-set");

const pool = new pg.Pool({
  host: DB_HOST,
  port: Number(DB_PORT),
  database: POSTGRES_DB,
  user: "app_user", // bukan admin, supaya kena RLS
  password: APP_DB_PASSWORD,
});
pool.on("error", (err) => {
  console.error("pg pool error:", err);
});

export const db = new Kysely<DB>({
  dialect: new PostgresDialect({ pool }),
});

/** Semua query data toko wajib lewat sini. */
export function withTenant<T>(tenantId: string, fn: (trx: Transaction<DB>) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    return fn(trx);
  });
}

export async function tenantIdBySlug(slug: string): Promise<string | null> {
  const { rows } = await sql<{ id: string | null }>`select tenant_id_by_slug(${slug}) as id`.execute(db);
  return rows[0]?.id ?? null;
}
