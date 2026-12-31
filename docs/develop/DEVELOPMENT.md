# VitalSense Development Setup Guide

This guide covers the development and deployment setup for VitalSense using Cloudflare Workers.

## Quick Start

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Start development server:**

   ```bash
   pnpm dev
   ```

3. **Start Cloudflare Workers development:**
   ```bash
   pnpm cf:dev
   ```

## Environment Configuration

### Development Environment

- Copy `.env.development` to `.env.local` and update values
- Set your Cloudflare Account ID and API Token
- Configure database URLs for local development

### Production Environment

- Set environment variables in GitHub Secrets:
  - `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN`
  - Database and storage credentials

## Build Commands

- `pnpm build` - Build the React application
- `pnpm build:worker` - Build the Cloudflare Worker
- `pnpm build:all` - Build both React app and Cloudflare Worker
- `pnpm format` - Format code with Prettier
- `pnpm lint` - Run ESLint

## Deployment

### Preview Deployment

The shared test copy, `health-app-preview`:

```bash
pnpm deploy:preview
```

### Production Deployment

```bash
pnpm deploy:prod
```

### Automatic Deployment

- Push to `develop` branch → deploys to development environment
- Push to `main` branch → deploys to production environment

## Cloudflare Workers Setup

1. **Install `cf`, Cloudflare's CLI:** `pnpm install` does it. Run it as `pnpm cf <command>`.

2. **Login to Cloudflare** (once per computer; it doesn't use an older Wrangler login):

   ```bash
   pnpm cf auth login
   ```

3. **Configure the database, KV and R2:**
   - Health records: `pnpm db:local` creates the tables of the local D1 database (`pnpm cf:dev` does it too)
   - Changes to the tables: add a file to `cloudflare/migrations/`, and run `pnpm db:prod` before the deploy that needs it
   - Create KV namespace: `pnpm cf kv namespaces create --title HEALTH_KV`
   - Create R2 bucket: `pnpm cf r2 buckets create --name health-storage`
   - Update the IDs in `cloudflare/cloudflare.config.ts`

## IDE Setup

The project includes optimized VS Code settings:

- Auto-formatting on save
- ESLint integration
- Tailwind CSS IntelliSense
- TypeScript support
- Debugging configurations

## File Structure

```
├── .env.development          # Development environment variables
├── .env.production          # Production environment variables
├── .github/workflows/       # GitHub Actions for CI/CD
├── .vscode/                # VS Code configuration
├── dist/                   # React app build output
├── dist-worker/            # Cloudflare Worker build output
├── src/
│   ├── worker.ts           # Cloudflare Worker entry point
│   └── ...                 # React app source
├── cloudflare/             # Cloudflare Workers configuration, for `cf`
└── vite.worker.config.ts   # Vite config for worker build
```

## Troubleshooting

- Ensure all environment variables are set correctly
- Check Cloudflare dashboard for KV/R2 resource IDs
- Verify GitHub repository secrets are configured
- Use `pnpm cf observability tail --worker health-app-prod` to debug worker issues
