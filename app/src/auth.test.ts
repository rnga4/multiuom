import assert from "node:assert/strict";
import { after, test } from "node:test";
import jwt from "@fastify/jwt";
import argon2 from "argon2";
import Fastify from "fastify";
import { authRoutes } from "./auth.js";
import { db, tenantIdBySlug, withTenant } from "./db.js";

// Butuh tenant "demo" dari db/seed/dev.sql. User uji dibuat dan dihapus sendiri.
after(() => db.destroy());

test("logout mencabut refresh token lama", async (t) => {
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(authRoutes);
  t.after(() => app.close());

  const tid = await tenantIdBySlug("demo");
  assert.ok(tid, "tenant demo tidak ada (jalankan db/seed/dev.sql)");
  const email = `test-logout-${Date.now()}@demo.local`;
  const user = await withTenant(tid, async (trx) =>
    trx
      .insertInto("users")
      .values({
        tenant_id: tid,
        name: "TEST-logout",
        email,
        password_hash: await argon2.hash("rahasia-uji"),
        role: "cashier",
      })
      .returning("id")
      .executeTakeFirstOrThrow(),
  );
  t.after(() => withTenant(tid, (trx) => trx.deleteFrom("users").where("id", "=", user.id).execute()));

  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { slug: "demo", email, password: "rahasia-uji" },
  });
  assert.equal(login.statusCode, 200, login.body);
  const tokens = login.json();

  const refreshOk = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: tokens.refreshToken } });
  assert.equal(refreshOk.statusCode, 200, refreshOk.body);

  const out = await app.inject({
    method: "POST",
    url: "/auth/logout",
    headers: { authorization: `Bearer ${tokens.accessToken}` },
  });
  assert.equal(out.statusCode, 200, out.body);

  const dead = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: tokens.refreshToken } });
  assert.equal(dead.statusCode, 401, "refresh token lama harus mati setelah logout");

  const relogin = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { slug: "demo", email, password: "rahasia-uji" },
  });
  assert.equal(relogin.statusCode, 200, relogin.body);
  const ok = await app.inject({
    method: "POST",
    url: "/auth/refresh",
    payload: { refreshToken: relogin.json().refreshToken },
  });
  assert.equal(ok.statusCode, 200, "login baru harus langsung bisa refresh");
});
