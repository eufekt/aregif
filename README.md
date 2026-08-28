# aregif

are.na channel to gif. Plain HTML + JS, no build step, no dependencies.

## Structure

- `index.html`, `app.js`, `vendor/` — the site. This folder is the deploy artifact.
- `wrangler.jsonc` — Cloudflare Workers static assets config.
- `.github/workflows/deploy.yml` — deploys to Cloudflare on every push to `main`.

## Deploy manually

```sh
npx wrangler deploy
```

Requires being logged in with `npx wrangler login`.

## CI

Pushes to `main` deploy automatically via GitHub Actions. Secrets required on the repo:

- `CLOUDFLARE_API_TOKEN` — token with "Edit Cloudflare Workers" permissions
- `CLOUDFLARE_ACCOUNT_ID`
