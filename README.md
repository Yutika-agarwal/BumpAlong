# Bumpalong

Give and get pregnancy, postpartum and baby items free from neighbors. Bumpalong fixes what makes Buy Nothing groups hard for parents: buried posts, no-shows, unfair "first to comment" claiming, and unsafe baby gear changing hands.

## What's here

| Path | What it is |
|---|---|
| `packages/core` | Shared rules used by the app and the API: the catalog (17 categories across 5 life stages), points tiers, monthly allowance and cap, listing safety checks, and the claim lottery. |
| `apps/api` | Fastify API for listings, interest, the draw, handoff confirmation and the points ledger. Runs on an in-memory store today. |
| `apps/api/db/migrations` | Postgres and PostGIS schema the API moves to next. |
| `web` | The public site (vanilla JS, built from `web/src`) and an invite-only pilot build. Safety, terms and privacy pages. |
| `supabase` | The database for the public site: schema, row checks and every move that touches points, with tests. See `docs/PUBLIC-SETUP.md`. |
| `docs/affiliate.md` | How Amazon affiliate links work, where they appear, and the Associates rules they follow. |
| `docs/prototype.html` | The clickable prototype the product was designed with. Open it in a browser. |

## Run it

```sh
npm install
npm run build -w @bumpalong/core
npm test            # all packages
npm run test:db     # supabase/schema.sql against a local Postgres
npm run build:web   # rebuild web/app.js after editing web/src
npm run dev:api     # API on http://localhost:3000
```

Try it:

```sh
curl localhost:3000/catalog
curl -X POST localhost:3000/listings/check -H 'content-type: application/json' \
  -d '{"title":"Crib bumper set","category":"Sleep","subcategory":"Cribs","condition":"Like new"}'
```

Until sign-in lands, requests that need a user pass an `x-user-id` header.

## Key rules (from the PRD)

- New members start with 300 points. Items are Small (50), Medium (150) or Large (300); the giver earns the same amount when a handoff is confirmed.
- Everyone can receive 2 Small and 1 Medium item a month without points, so nobody is shut out at 0.
- Receiving is capped at 8 items a month; Large items count as 2.
- Popular items go to a lottery when the claim window closes. The draw is deterministic per listing, so retries can't change the winner.
- Points only move when the handoff is confirmed, through an append-only ledger with idempotency keys.
- Amazon affiliate links appear only where buying new helps: new parts for used pumps, must-be-new items, and after losing a draw. See `docs/affiliate.md`.
- Safety checks block banned items (crib bumpers, inclined sleepers, breast milk and more), expired or crashed car seats, used open-system pumps and personal pump parts, opened formula, modified sleep products, pre-2011 cribs, and used items that must be new.

Browser smoke test (needs Python Playwright): `npm run build:web && python3 web/test/smoke.py`.

## Next

1. Launch setup: Supabase project, own SMTP, legal placeholders, Amazon tag (see `docs/PUBLIC-SETUP.md`).
2. Phone verification, then notifications for wins and pickups.
3. Expo app for iOS, Android and web, using `@bumpalong/core`.
4. Pickup reminders, and pickup times the giver chooses (today they are four fixed slots).
5. CPSC recall lookup, and photos with location stripping and face blurring.
