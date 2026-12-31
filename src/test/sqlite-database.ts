/** The Worker's database for tests: SQLite in memory, with the real migrations. */
import { globSync, readFileSync } from 'node:fs';
import type { Database, DatabaseStatement } from '@/worker/types';

type Value = string | number | null;

export const migrationStatements = (): string[] =>
  globSync('cloudflare/migrations/*.sql')
    .sort((a, b) => a.localeCompare(b))
    .map((file) => readFileSync(file, 'utf8'));

export interface TestDatabase extends Database {
  rows: <T>(sql: string, ...values: Value[]) => T[];
  /** How many statements the Worker ran. */
  ran: () => number;
}

export function createTestDatabase(): TestDatabase {
  // Not an import: the bundler of the tests does not know this module
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(':memory:');
  migrationStatements().forEach((sql) => db.exec(sql));
  let ran = 0;

  const statement = (sql: string, values: Value[] = []): DatabaseStatement => ({
    bind: (...bound) => statement(sql, bound),
    all: async <T>() => {
      ran += 1;
      return { results: db.prepare(sql).all(...values) as T[] };
    },
    run: async () => {
      ran += 1;
      return {
        meta: { changes: Number(db.prepare(sql).run(...values).changes) },
      };
    },
  });

  return {
    prepare: (sql) => statement(sql),
    rows: <T>(sql: string, ...values: Value[]) =>
      db.prepare(sql).all(...values) as T[],
    ran: () => ran,
  };
}
