import argon2 from "argon2";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { tenantIdBySlug, withTenant, type Role } from "./db.js";

interface Claims {
  sub: string;
  tid: string;
  role: Role;
  typ: "access" | "refresh";
  ver: number;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: Claims;
    user: Claims;
  }
}

const loginBody = z.object({
  slug: z.string().min(1),
  email: z.string().email().toLowerCase(),
  password: z.string().min(1).max(200),
});
const refreshBody = z.object({ refreshToken: z.string().min(1) });

// hash palsu: waktu respons sama walau email tidak ada
const dummyHash = await argon2.hash("dummy-password");

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  try {
    await req.jwtVerify();
    if (req.user.typ !== "access") throw new Error("bukan access token");
  } catch {
    return reply.code(401).send({ error: "unauthorized" });
  }
}

export async function authRoutes(app: FastifyInstance) {
  const sign = (c: Omit<Claims, "typ">) => ({
    accessToken: app.jwt.sign({ ...c, typ: "access" }, { expiresIn: "15m" }),
    refreshToken: app.jwt.sign({ ...c, typ: "refresh" }, { expiresIn: "7d" }),
  });

  app.post("/auth/login", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = loginBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "input tidak valid" });
    const { slug, email, password } = body.data;

    const tid = await tenantIdBySlug(slug);
    const user = tid
      ? await withTenant(tid, (trx) =>
          trx
            .selectFrom("users")
            .select(["id", "password_hash", "role", "token_version"])
            .where("email", "=", email)
            .where("is_active", "=", true)
            .executeTakeFirst(),
        )
      : undefined;

    const valid = await argon2.verify(user?.password_hash ?? dummyHash, password);
    if (!tid || !user || !valid) return reply.code(401).send({ error: "login gagal" });

    return sign({ sub: user.id, tid, role: user.role, ver: user.token_version });
  });

  app.post("/auth/refresh", async (req, reply) => {
    const body = refreshBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "input tidak valid" });

    let claims: Claims;
    try {
      claims = app.jwt.verify<Claims>(body.data.refreshToken);
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
    if (claims.typ !== "refresh") return reply.code(401).send({ error: "unauthorized" });

    // cek ulang: user masih aktif dan toko tidak di-suspend
    const user = await withTenant(claims.tid, (trx) =>
      trx
        .selectFrom("users")
        .innerJoin("tenants", "tenants.id", "users.tenant_id")
        .select(["users.id", "users.role", "users.token_version"])
        .where("users.id", "=", claims.sub)
        .where("users.is_active", "=", true)
        .where("tenants.status", "in", ["trial", "active"])
        .executeTakeFirst(),
    );
    if (!user || user.token_version !== claims.ver) return reply.code(401).send({ error: "unauthorized" });

    return sign({ sub: user.id, tid: claims.tid, role: user.role, ver: user.token_version });
  });

  // naikkan token_version: refresh token yang beredar (mis. dicuri) langsung mati
  app.post("/auth/logout", { preHandler: requireAuth }, async (req) => {
    await withTenant(req.user.tid, (trx) =>
      trx
        .updateTable("users")
        .set({ token_version: sql`token_version + 1` })
        .where("id", "=", req.user.sub)
        .execute(),
    );
    return { ok: true };
  });

  app.get("/auth/me", { preHandler: requireAuth }, async (req) => {
    const { sub, tid } = req.user;
    return withTenant(tid, (trx) =>
      trx.selectFrom("users").select(["id", "name", "email", "role"]).where("id", "=", sub).executeTakeFirstOrThrow(),
    );
  });
}
