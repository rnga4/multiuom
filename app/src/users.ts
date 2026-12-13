import argon2 from "argon2";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";

const body = z.object({
  email: z.string().email().toLowerCase(),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(200),
  role: z.enum(["owner", "admin", "cashier", "warehouse"]),
});

export async function userRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/users", async (req) => {
    return withTenant(req.user.tid, (trx) =>
      trx
        .selectFrom("users")
        .select(["id", "name", "email", "role", "is_active"])
        .orderBy("name")
        .execute(),
    );
  });

  app.post("/users", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const parsed = body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    const b = parsed.data;
    if (b.role === "owner" && req.user.role !== "owner") return reply.code(403).send({ error: "hanya owner bisa membuat owner" });

    const password_hash = await argon2.hash(b.password);
    try {
      const row = await withTenant(req.user.tid, (trx) =>
        trx
          .insertInto("users")
          .values({ tenant_id: req.user.tid, name: b.name, email: b.email, password_hash, role: b.role })
          .returning("id")
          .executeTakeFirstOrThrow(),
      );
      return reply.code(201).send(row);
    } catch (err) {
      if (err instanceof Error && "code" in err && err.code === "23505") return reply.code(409).send({ error: "email sudah dipakai" });
      throw err;
    }
  });
}
