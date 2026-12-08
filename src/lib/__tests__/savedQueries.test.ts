import { describe, expect, it } from "vitest";
import {
  buildTabFromSavedQuery,
  formatSavedQueryFilename,
  isMongoSavedQuery,
  isRedisSavedQuery,
  parseMongoSavedQueryPayload,
  validateQueryName,
} from "../savedQueries";

describe("savedQueries", () => {
  it("detects SQL, MongoDB, and Redis saved query extensions and formats names", () => {
    const sqlQuery = { name: "orders", path: "/tmp/orders.sql" };
    const mongoQuery = { name: "events", path: "/tmp/events.mongodb.json" };
    const redisQuery = { name: "cache", path: "/tmp/cache.redis" };

    expect(isMongoSavedQuery(mongoQuery)).toBe(true);
    expect(isRedisSavedQuery(redisQuery)).toBe(true);
    expect(formatSavedQueryFilename(sqlQuery)).toBe("orders.sql");
    expect(formatSavedQueryFilename(mongoQuery)).toBe("events.mongodb.json");
    expect(formatSavedQueryFilename(redisQuery)).toBe("cache.redis");
  });

  it("parses Mongo saved query payloads and rejects malformed JSON", () => {
    const valid = parseMongoSavedQueryPayload(
      JSON.stringify({ version: 1, mode: "pipeline", collection: "logs", stages: [] })
    );
    expect(valid?.mode).toBe("pipeline");
    expect(valid?.collection).toBe("logs");

    expect(parseMongoSavedQueryPayload("{bad json")).toBeNull();
    expect(parseMongoSavedQueryPayload(JSON.stringify({ mode: "other" }))).toBeNull();
  });

  it("builds workbench tabs matching saved query engine", () => {
    const tab = buildTabFromSavedQuery(
      {
        id: "sq-1",
        folder: "",
        name: "users",
        path: "/queries/users.mongodb.json",
        sql: JSON.stringify({ version: 1, mode: "mql", collection: "users" }),
        connectionId: "conn-mongo",
        database: "app",
        updatedAt: "2026-12-08T00:00:00Z",
      },
      { schema: "public" }
    );
    expect(tab.kind).toBe("mongo_query");
    expect(tab.collection).toBe("users");
    expect(tab.connectionId).toBe("conn-mongo");

    const redisTab = buildTabFromSavedQuery({
      id: "sq-2",
      folder: "",
      name: "health",
      path: "/queries/health.redis",
      sql: "PING",
      updatedAt: "2026-12-08T00:00:00Z",
    });
    expect(redisTab.kind).toBe("redis_console");
    expect(redisTab.database).toBe("db0");
  });

  it("rejects empty names, dots, and path traversal characters", () => {
    expect(validateQueryName("   ")).toBe("Query name is required.");
    expect(validateQueryName("..")).toBe("Invalid query name.");
    expect(validateQueryName("../secret")).toMatch(/cannot contain/);
    expect(validateQueryName("monthly_report.sql")).toBeNull();
  });
});
