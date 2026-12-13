import { Kysely, PostgresDialect, sql, type Generated, type Transaction } from "kysely";
import pg from "pg";

export type Role = "owner" | "admin" | "cashier" | "warehouse";

export interface DB {
  tenants: { id: string; status: "trial" | "active" | "suspended" | "closed" };
  users: {
    id: Generated<string>;
    tenant_id: string;
    name: string;
    email: string;
    password_hash: string;
    role: Role;
    is_active: Generated<boolean>;
  };
  products: { id: string; sku: string; name: string; is_active: boolean };
}

const { APP_DB_PASSWORD, DB_PORT = "5432", DB_HOST = "127.0.0.1", POSTGRES_DB = "multiuom" } = process.env;
if (!APP_DB_PASSWORD) throw new Error("APP_DB_PASSWORD belum di-set");

export const db = new Kysely<DB>({
  dialect: new PostgresDialect({
    pool: new pg.Pool({
      host: DB_HOST,
      port: Number(DB_PORT),
      database: POSTGRES_DB,
      user: "app_user", // bukan admin, supaya kena RLS
      password: APP_DB_PASSWORD,
    }),
  }),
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
