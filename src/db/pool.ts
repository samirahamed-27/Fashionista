import fs from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { loadDatabaseConfig } from "../config/env.js";

export interface SqlClient {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface TransactionPool extends SqlClient {
  connect(): Promise<PoolClient & { release(): void }>;
  end(): Promise<void>;
}

export function createPgPool(databaseUrl?: string): Pool {
  const url = databaseUrl ?? loadDatabaseConfig().databaseUrl;
  return new Pool({
    connectionString: url,
  });
}

/**
 * Format a numeric embedding vector into pgvector literal text: `[0.1,0.2,...]`.
 */
export function formatPgVector(vector: number[]): string {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error("Embedding vector must be a non-empty number array");
  }
  const formatted = vector.map((n) => {
    if (!Number.isFinite(n)) {
      throw new Error("Embedding vector contains non-finite value");
    }
    return Number(n).toString();
  });
  return `[${formatted.join(",")}]`;
}

/**
 * Parse a pgvector string `[0.1,0.2,...]` or array into `number[]`.
 */
export function parsePgVector(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value.map(Number);
  }
  if (typeof value === "string") {
    const trimmed = value.trim().replace(/^\[/, "").replace(/\]$/, "");
    if (!trimmed) return [];
    return trimmed.split(",").map((part) => Number(part.trim()));
  }
  return [];
}

export async function runSqlMigrations(
  pool: SqlClient,
  migrationsDir = path.resolve(process.cwd(), "migrations"),
): Promise<string[]> {
  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];

  for (const file of sqlFiles) {
    const sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
    await pool.query(sql);
    applied.push(file);
  }

  return applied;
}
