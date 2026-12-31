/**
 * Where health records live in KV: `health:{user}:{type}:{processedAt}:{id}`.
 *
 * The user comes first, so listing a prefix can only return that user's records. The id keeps two
 * readings of the same type and time apart.
 */
import { getTtlSecondsForType } from '@/lib/retention';
import { encryptJSON, getAesKey } from '@/lib/security';
import type { ProcessedHealthData } from '@/schemas/health';
import type { Env } from './types';

/** The start of every key of one user's records, or of one type of them. */
export function recordPrefix(userId: string, type?: string): string {
  const user = `health:${encodeURIComponent(userId)}:`;
  return type ? `${user}${type}:` : user;
}

function recordKey(userId: string, record: ProcessedHealthData): string {
  return `${recordPrefix(userId, record.type)}${record.processedAt}:${crypto.randomUUID()}`;
}

/** The record as this user's own, whatever user the sender named in it. */
export function ownedBy(
  userId: string,
  record: ProcessedHealthData
): ProcessedHealthData {
  return { ...record, source: { ...record.source, userId } };
}

/** Store a record for this user, encrypted when the Worker has a key. Does nothing without KV. */
export async function storeRecord(
  env: Env,
  userId: string,
  record: ProcessedHealthData
): Promise<void> {
  const kv = env.HEALTH_KV;
  if (!kv) return;
  const owned = ownedBy(userId, record);
  const payload = env.ENC_KEY
    ? await encryptJSON(await getAesKey(env.ENC_KEY), owned)
    : JSON.stringify(owned);
  await kv.put(recordKey(userId, owned), payload, {
    expirationTtl: getTtlSecondsForType(owned.type, env.ENVIRONMENT),
  });
}
