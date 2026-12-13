import Fastify from "fastify";
import { sql } from "kysely";
import { db } from "./db.js";

const app = Fastify({ logger: true });

app.get("/health", async () => {
  await sql`select 1`.execute(db);
  return { ok: true };
});

await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
