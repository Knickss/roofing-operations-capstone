import { createHash } from "node:crypto";
import { Prisma, PrismaClient } from "./generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured.");
}

if (!/^postgres(ql)?:\/\//i.test(connectionString)) {
  throw new Error(
    "DATABASE_URL must be an absolute postgres URL (postgresql://...). Invalid values parse as host \"base\" and fail with P1001.",
  );
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  prismaSchema: string | undefined;
};

// Hot reload preserves globalThis even after prisma generate adds models or
// fields. Only reuse a client created from the current generated schema.
const prismaSchema = createHash("sha256")
  .update(JSON.stringify(Prisma.dmmf.datamodel))
  .digest("hex");

function createPrismaClient() {
  const pool = new pg.Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
    // Supabase pooler presents a cert chain that Node's default CA set rejects
    // when sslmode=require is treated as verify-full (pg 8.x).
    ssl: { rejectUnauthorized: false },
  });

  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

const cachedPrisma = globalForPrisma.prismaSchema === prismaSchema
  ? globalForPrisma.prisma
  : undefined;

export const prisma = cachedPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  const previousPrisma = globalForPrisma.prisma;
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaSchema = prismaSchema;

  if (previousPrisma && previousPrisma !== prisma) {
    void previousPrisma.$disconnect().catch(() => {
      console.error("[prisma] Could not disconnect the outdated development client.");
    });
  }
}
