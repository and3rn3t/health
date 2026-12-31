# Secret Management

## Principles

1. **Never commit secrets** to Git — not even "dev-local" values.
2. **Use environment-specific mechanisms** for each target:
   - **Local dev**: `.env.development.local` for the app, `.dev.vars` for the Worker (both gitignored)
   - **Cloudflare Workers**: `pnpm cf workers secrets update <NAME> --worker <worker> --type secret_text`, which asks for the value
   - **Docker Compose**: `${VAR:-default}` syntax referencing a `.env` file
   - **CI/CD**: GitHub Actions secrets (`${{ secrets.NAME }}`)

## Required Secrets

| Secret                 | Purpose                                               | Where to set          |
| ---------------------- | ----------------------------------------------------- | --------------------- |
| `DEVICE_JWT_SECRET`    | HS256 signing key for iOS device auth tokens          | Worker secret         |
| `ENC_KEY`              | AES-256 base64 key for encrypting health data at rest | Worker secret         |
| `CLOUDFLARE_API_TOKEN` | Deploy token for `cf deploy`                          | GitHub Actions secret |
| `SONAR_TOKEN`          | SonarCloud analysis token                             | GitHub Actions secret |

## Local Development

```bash
# Create your local env file (already gitignored)
cp .env.development.local.example .env.development.local

# Secrets for the local Worker (`pnpm cf:dev`), also gitignored. Only the names listed under
# "development" in cloudflare/cloudflare.config.ts are read.
echo 'DEVICE_JWT_SECRET="dev-local"' >> .dev.vars
```

## Production

```bash
# Generate a strong secret (32+ bytes)
openssl rand -base64 32

# Set on the live Worker
pnpm cf workers secrets update DEVICE_JWT_SECRET --worker health-app-prod --type secret_text
pnpm cf workers secrets update ENC_KEY --worker health-app-prod --type secret_text
```

## Rotation

### Cadence

- Standard: every 90 days (max age enforced in CI via `scripts/ci/secret-rotation-check.mjs --max-age-days=90`).
- Early rotation triggers: suspected leak, role change, scope change, incident.

### Procedure

1. Generate a new value:
   ```bash
   openssl rand -hex 32
   ```
2. Set secret for target environment:
   ```bash
   pnpm cf workers secrets update DEVICE_JWT_SECRET --worker health-app-prod --type secret_text
   ```
3. Repeat for development/staging if applicable.
4. Update rotation metadata in `.secrets/rotation.json`:
   ```json
   {
     "name": "DEVICE_JWT_SECRET",
     "lastRotated": "2026-04-07T00:00:00.000Z",
     "notes": "reason / ticket id"
   }
   ```
5. Deploy Worker: `pnpm deploy:prod`.
6. Monitor logs for auth errors for 15 minutes.

### Impact of Rotation

- **`DEVICE_JWT_SECRET`**: Existing device tokens signed with the old key fail auth. Devices must re-authenticate.
- **`ENC_KEY`**: Data encrypted with the old key cannot be decrypted. Plan a migration if rotating.

### Emergency Rotation

1. Invalidate old tokens server-side (add short-term dual-validation window if required).
2. Rotate secret immediately.
3. Force redeploy.
4. Investigate root cause and document in incident log.

### CI Enforcement

The CI job runs `node scripts/ci/secret-rotation-check.mjs --max-age-days=90` and fails if any secret exceeds the threshold. Use `--fail-soft` only on exploratory branches.
