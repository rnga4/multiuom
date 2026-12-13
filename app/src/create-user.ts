import argon2 from "argon2";
import { db, tenantIdBySlug, withTenant } from "./db.js";

const [slug, email, name] = process.argv.slice(2);
const password = process.env.PW;
if (!slug || !email || !name || !password || password.length < 8) {
  throw new Error("pakai: PW=<min 8 char> npm run create-user -w app -- <slug> <email> <nama>");
}

const tid = await tenantIdBySlug(slug);
if (!tid) throw new Error(`toko ${slug} tidak ada`);

const password_hash = await argon2.hash(password);
await withTenant(tid, (trx) =>
  trx
    .insertInto("users")
    .values({ tenant_id: tid, email: email.toLowerCase(), name, password_hash, role: "owner" })
    .execute(),
);
console.log("owner dibuat:", email);
await db.destroy();
