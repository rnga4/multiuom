import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { authRoutes } from "./auth.js";
import { db } from "./db.js";
import { productRoutes } from "./products.js";
import { salesRoutes } from "./sales.js";
import { inventoryRoutes } from "./inventory.js";
import { opnameRoutes } from "./opname.js";
import { customerRoutes } from "./customers.js";
import { userRoutes } from "./users.js";
import { purchaseRoutes } from "./purchases.js";
import { warehouseRoutes } from "./warehouses.js";
import { dashboardRoutes } from "./dashboard.js";

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error("JWT_SECRET minimal 32 karakter");

const trustProxy = process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1";
const app = Fastify({ logger: true, trustProxy });
// pesan 4xx (validasi/bisnis) diteruskan; detail 500 (SQL, koneksi) hanya ke log
app.setErrorHandler((err, req, reply) => {
  const statusCode =
    err instanceof Error && "statusCode" in err && typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 500
      ? err.statusCode
      : 500;
  if (statusCode === 500) req.log.error({ err }, "internal error");
  return reply.code(statusCode).send({ error: statusCode === 500 ? "internal error" : (err as Error).message });
});
await app.register(rateLimit, { global: false });
await app.register(jwt, { secret });
await app.register(authRoutes);
await app.register(productRoutes);
await app.register(salesRoutes);
await app.register(inventoryRoutes);
await app.register(opnameRoutes);
await app.register(customerRoutes);
await app.register(userRoutes);
await app.register(purchaseRoutes);
await app.register(warehouseRoutes);
await app.register(dashboardRoutes);

app.get("/health", async () => {
  await sql`select 1`.execute(db);
  return { ok: true };
});

// UI kasir (hasil build web/). Kalau belum di-build, API tetap jalan.
const webRoot = fileURLToPath(new URL("../../web/dist", import.meta.url));
if (existsSync(webRoot)) {
  await app.register(fastifyStatic, { root: webRoot });
}

app.get("/favicon.ico", async (_req, reply) => reply.code(204).send());

await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
