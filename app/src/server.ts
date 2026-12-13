import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { sql } from "kysely";
import { authRoutes } from "./auth.js";
import { db } from "./db.js";
import { productRoutes } from "./products.js";
import { salesRoutes } from "./sales.js";
import { inventoryRoutes } from "./inventory.js";
import { customerRoutes } from "./customers.js";

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error("JWT_SECRET minimal 32 karakter");

const app = Fastify({ logger: true });
await app.register(rateLimit, { global: false });
await app.register(jwt, { secret });
await app.register(authRoutes);
await app.register(productRoutes);
await app.register(salesRoutes);
await app.register(inventoryRoutes);
await app.register(customerRoutes);

app.get("/health", async () => {
  await sql`select 1`.execute(db);
  return { ok: true };
});

await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
