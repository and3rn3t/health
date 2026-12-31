/**
 * Health records in the D1 database (cloudflare/migrations). Every function takes the signed-in
 * user and touches only the records of that user, except the nightly clean-up.
 */
import { getTtlSecondsForType } from '@/lib/retention';
import { decryptJSON, encryptJSON, getAesKey } from '@/lib/security';
import {
  processedHealthDataSchema,
  type ProcessedHealthData,
} from '@/schemas/health';
import type { Env } from './types';

export type Collection = 'health' | 'live_gait' | 'live_balance';

export interface NewRecord {
  /** The same id replaces the earlier record. Without one, the record is always a new one. */
  id?: string;
  type: string;
  recordedAt: string;
  ttlSeconds: number;
  value: unknown;
}

export interface RecordQuery {
  limit: number;
  type?: string;
  from?: string;
  to?: string;
  /** `nextCursor` of the page before. */
  cursor?: string;
}

export interface RecordPage {
  values: unknown[];
  nextCursor?: string;
}

interface Row {
  id: string;
  recorded_at: number;
  payload: string;
}

const CURSOR = /^(\d+)_(.+)$/;

export const isCursor = (text: string): boolean => CURSOR.test(text);

const encryptionKey = async (env: Env): Promise<CryptoKey | null> =>
  env.ENC_KEY ? getAesKey(env.ENC_KEY) : null;

async function readPayload(
  payload: string,
  key: CryptoKey | null
): Promise<unknown> {
  try {
    return key
      ? await decryptJSON<unknown>(key, payload)
      : (JSON.parse(payload) as unknown);
  } catch {
    return null;
  }
}

/** Stores all of them or, when one fails, none. Does nothing without a database. */
export async function saveRecords(
  env: Env,
  userId: string,
  collection: Collection,
  records: NewRecord[]
): Promise<void> {
  if (!env.HEALTH_DB || records.length === 0) return;
  const key = await encryptionKey(env);
  const now = Date.now();
  const rows = await Promise.all(
    records.map(async (record) => ({
      id: record.id ?? crypto.randomUUID(),
      type: record.type,
      recordedAt: Date.parse(record.recordedAt),
      expiresAt: now + record.ttlSeconds * 1000,
      payload: key
        ? await encryptJSON(key, record.value)
        : JSON.stringify(record.value),
    }))
  );
  // One statement for all rows: a request may only make a limited number of queries
  await env.HEALTH_DB.prepare(
    `INSERT OR REPLACE INTO records
       (user_id, collection, id, type, recorded_at, expires_at, payload)
     SELECT ?1, ?2, value ->> 'id', value ->> 'type', value ->> 'recordedAt',
       value ->> 'expiresAt', value ->> 'payload'
     FROM json_each(?3)`
  )
    .bind(userId, collection, JSON.stringify(rows))
    .run();
}

/** The newest records first. */
export async function listRecords(
  env: Env,
  userId: string,
  collection: Collection,
  query: RecordQuery
): Promise<RecordPage> {
  if (!env.HEALTH_DB) return { values: [] };
  const where = ['user_id = ?', 'collection = ?', 'expires_at > ?'];
  const values: (string | number)[] = [userId, collection, Date.now()];
  const only = (condition: string, ...bound: (string | number)[]): void => {
    where.push(condition);
    values.push(...bound);
  };

  if (query.type) only('type = ?', query.type);
  if (query.from) only('recorded_at >= ?', Date.parse(query.from));
  if (query.to) only('recorded_at <= ?', Date.parse(query.to));
  const after = query.cursor ? CURSOR.exec(query.cursor) : null;
  if (after) only('(recorded_at, id) < (?, ?)', Number(after[1]), after[2]!);

  const { results } = await env.HEALTH_DB.prepare(
    `SELECT id, recorded_at, payload FROM records WHERE ${where.join(' AND ')}
     ORDER BY recorded_at DESC, id DESC LIMIT ?`
  )
    // One more than asked for tells whether there is another page
    .bind(...values, query.limit + 1)
    .all<Row>();

  const page = results.slice(0, query.limit);
  const last = page.at(-1);
  const key = await encryptionKey(env);
  return {
    values: await Promise.all(page.map((row) => readPayload(row.payload, key))),
    nextCursor:
      last && results.length > query.limit
        ? `${last.recorded_at}_${last.id}`
        : undefined,
  };
}

/** Deletes what is past its time, for every user. */
export async function deleteExpiredRecords(env: Env): Promise<number> {
  if (!env.HEALTH_DB) return 0;
  const { meta } = await env.HEALTH_DB.prepare(
    'DELETE FROM records WHERE expires_at <= ?'
  )
    .bind(Date.now())
    .run();
  return meta.changes;
}

/** The record as this user's own, whatever user the sender named in it. */
export function ownedBy(
  userId: string,
  record: ProcessedHealthData
): ProcessedHealthData {
  return { ...record, source: { ...record.source, userId } };
}

export async function saveHealthData(
  env: Env,
  userId: string,
  data: ProcessedHealthData[]
): Promise<void> {
  await saveRecords(
    env,
    userId,
    'health',
    data.map((record) => ({
      type: record.type,
      recordedAt: record.processedAt,
      ttlSeconds: getTtlSecondsForType(record.type, env.ENVIRONMENT),
      value: ownedBy(userId, record),
    }))
  );
}

export async function listHealthData(
  env: Env,
  userId: string,
  query: RecordQuery
): Promise<{ data: ProcessedHealthData[]; nextCursor?: string }> {
  const page = await listRecords(env, userId, 'health', query);
  const data = page.values.flatMap((value) => {
    const parsed = processedHealthDataSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  return { data, nextCursor: page.nextCursor };
}
