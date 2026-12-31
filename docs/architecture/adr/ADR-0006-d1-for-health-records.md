# ADR-0006: D1 for Health Records

## Status

Accepted

## Date

2026-12-31

## Context

Health records were in Workers KV under `health:{user}:{type}:{time}:{id}`. KV lists keys in one order only, by name, so:

- a list with a limit returned the oldest records, not the newest
- "the newest of any type" could not be asked at all, because the type came before the time
- date filters applied only to the page that was already read
- export and deletion for one user meant reading every key

The store was empty when this was decided, so nothing had to be moved.

## Decision

Store health records, live gait snapshots and balance results in one **D1** table, `records` (`cloudflare/migrations`). All access goes through `src/worker/records.ts`.

- Every query names the signed-in user first.
- The payload is encrypted when `ENC_KEY` is set. The user, the type and the times are readable, because the database sorts and deletes by them.
- Every record has a time it expires. Reading skips expired records, and a nightly job deletes them.
- A batch is stored in one statement, all or nothing.

KV stays for user settings and configuration.

## Consequences

- Newest first, exact date ranges and stable paging work for every type.
- Export and deletion for one user (#451) become one query each.
- Tables change through migrations, which run before the deploy that needs them (`pnpm db:prod`).
- D1 does not remove old records by itself, so the nightly job matters.

## Alternatives Rejected

- **KV with the time reversed in the key**: newest first per type, but one list for each type, and date filters stay partial.
- **One Durable Object per user**: strong isolation, but clean-up and counting across users get harder, and nothing needs that yet.
