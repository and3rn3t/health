# Data Retention Policy (baseline)

This file documents baseline retention targets for health data. Values should be reviewed by compliance and product stakeholders and adjusted per policy.

Summary (by type)

- heart_rate: 30 days
- steps: 30 days
- walking_steadiness: 180 days
- sleep: 90 days
- activity: 90 days
- fall_event: 365 days

Implementation

- The Worker uses `getTtlSecondsForType(type, ENVIRONMENT)` to set when a record expires (`expires_at` in the D1 database). Expired records are never shown, and a nightly job deletes them.
- Non-production TTLs are capped at 2 days for safety.
- For long-lived storage (beyond these times), use R2 with server-side and app-level encryption, and document retention windows per object class.

Review cadence

- Quarterly or on material changes to processing activities, regulatory guidance, or customer agreements.
