import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generated = vi.hoisted(() => ({
  datamodel: {
    models: [{ name: "BusinessSettings", fields: [{ name: "id", type: "Int" }] }],
  },
  createClient: vi.fn(),
}));

vi.mock("./generated/prisma/client", () => ({
  Prisma: { get dmmf() { return { datamodel: generated.datamodel }; } },
  PrismaClient: generated.createClient,
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("pg", () => ({ default: { Pool: class {} } }));

const cache = globalThis as unknown as { prisma?: unknown; prismaSchema?: string };
const originalClient = cache.prisma;
const originalSchema = cache.prismaSchema;

describe("Prisma client across development hot reloads", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost:5432/test");
    delete cache.prisma;
    delete cache.prismaSchema;
    generated.datamodel = {
      models: [{ name: "BusinessSettings", fields: [{ name: "id", type: "Int" }] }],
    };
    generated.createClient.mockReset();
    generated.createClient.mockImplementation(function () {
      return {
        businessSettings: { findUnique: vi.fn().mockResolvedValue(null) },
        $disconnect: vi.fn().mockResolvedValue(undefined),
      };
    });
  });

  afterEach(() => {
    cache.prisma = originalClient;
    cache.prismaSchema = originalSchema;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("replaces the legacy cached client missing the settings model", async () => {
    const legacy = { $disconnect: vi.fn().mockResolvedValue(undefined) };
    cache.prisma = legacy;

    const { prisma } = await import("./prisma");

    await expect(prisma.businessSettings.findUnique({ where: { id: 1 } })).resolves.toBeNull();
    expect(prisma).not.toBe(legacy);
    expect(legacy.$disconnect).toHaveBeenCalledOnce();
    expect(cache.prisma).toBe(prisma);
  });

  it("reuses the connection when hot reload leaves the generated schema unchanged", async () => {
    const initial = (await import("./prisma")).prisma;
    vi.resetModules();
    const reloaded = (await import("./prisma")).prisma;

    expect(reloaded).toBe(initial);
    expect(generated.createClient).toHaveBeenCalledOnce();
    expect(initial.$disconnect).not.toHaveBeenCalled();
  });

  it.each(["model", "field"])("refreshes the client after regeneration adds a %s", async (change) => {
    const initial = (await import("./prisma")).prisma;
    if (change === "model") {
      generated.datamodel.models.push({ name: "Quotation", fields: [{ name: "id", type: "Int" }] });
    } else {
      generated.datamodel.models[0].fields.push({ name: "operatingDefaults", type: "Json" });
    }
    vi.resetModules();
    const reloaded = (await import("./prisma")).prisma;

    expect(reloaded).not.toBe(initial);
    expect(generated.createClient).toHaveBeenCalledTimes(2);
    expect(initial.$disconnect).toHaveBeenCalledOnce();
    expect(cache.prisma).toBe(reloaded);
  });

  it("keeps the replacement usable when the outdated connection cannot disconnect", async () => {
    const legacy = { $disconnect: vi.fn().mockRejectedValue(new Error("connection unavailable")) };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    cache.prisma = legacy;

    const { prisma } = await import("./prisma");

    await expect(prisma.businessSettings.findUnique({ where: { id: 1 } })).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith("[prisma] Could not disconnect the outdated development client.");
  });
});
