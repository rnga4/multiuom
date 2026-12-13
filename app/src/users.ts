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

const paramsSchema = z.object({ id: z.string().uuid() });
const patchBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(["owner", "admin", "cashier", "warehouse"]).optional(),
  isActive: z.boolean().optional(),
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

  app.patch("/users/:id", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const p = paramsSchema.safeParse(req.params);
    const parsed = patchBody.safeParse(req.body);
    if (!p.success || !parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    const targetId = p.data.id;

    if (b.role === "owner" && req.user.role !== "owner") return reply.code(403).send({ error: "hanya owner bisa menetapkan role owner" });
    if (b.isActive === false && targetId === req.user.sub) return reply.code(400).send({ error: "tidak bisa menonaktifkan akun sendiri" });

    const updated = await withTenant(req.user.tid, async (trx) => {
      const existing = await trx
        .selectFrom("users")
        .select(["id", "role", "token_version"])
        .where("id", "=", targetId)
        .executeTakeFirst();
      if (!existing) return null;
      if (existing.role === "owner" && req.user.role !== "owner") return "FORBIDDEN_OWNER" as const;

      const values: Record<string, unknown> = {};
      if (b.name !== undefined) values.name = b.name;
      if (b.role !== undefined) values.role = b.role;
      if (b.isActive !== undefined) values.is_active = b.isActive;
      if (b.isActive === false || (b.role !== undefined && b.role !== existing.role)) {
        values.token_version = existing.token_version + 1;
      }
      if (Object.keys(values).length === 0) return "EMPTY" as const;

      return trx
        .updateTable("users")
        .set(values)
        .where("id", "=", targetId)
        .returning(["id", "name", "email", "role", "is_active"])
        .executeTakeFirstOrThrow();
    });

    if (updated === null) return reply.code(404).send({ error: "user tidak ada" });
    if (updated === "FORBIDDEN_OWNER") return reply.code(403).send({ error: "forbidden" });
    if (updated === "EMPTY") return reply.code(400).send({ error: "tidak ada perubahan" });
    return reply.send(updated);
  });
}
