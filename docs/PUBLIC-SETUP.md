# Taking Bumpalong public

The public site is `web/index.html` plus `web/app.js`. It signs people in with Supabase Auth and keeps everything in a
Supabase Postgres database. `supabase/schema.sql` is tested on Postgres 16 (`npm run test:db`), but hasn't yet been run
against a live Supabase project, so do the first setup on a throwaway project.

## One-time setup

1. Create a project at supabase.com.
2. In the SQL editor, run `supabase/schema.sql`. It's safe to run again after you pull changes.
3. Authentication > Providers: leave Email on. To add Google sign-in, create a Google OAuth client and paste it in.
   Until then, set the `GOOGLE_SIGNIN` variable below to `false` to hide the Google button.
4. Authentication > URL Configuration: set the Site URL to your site's address (for example
   `https://yutika-agarwal.github.io/BumpAlong/`) and add the same address under Redirect URLs.
5. Authentication > Emails > SMTP: connect your own email sender (Resend, Postmark, SES...). Supabase's built-in
   sender is rate-limited and meant for testing, so sign-in links stop arriving once more than a few people join.
6. In GitHub, Settings > Secrets and variables > Actions > **Variables**, add `SUPABASE_URL` and `SUPABASE_ANON_KEY`
   (from Supabase Project settings > API). The anon key is meant to be public; row-level security protects the data.
7. Settings > Pages > Source: GitHub Actions. Push to `main` and `.github/workflows/pages.yml` publishes the site.
8. Sign in once, then make yourself an organizer in the SQL editor (your id is under Authentication > Users):
   ```sql
   update docs set data = data || '{"admin":true}' where col = 'members' and id = 'YOUR-USER-ID';
   ```
   Organizers get a Reports tab.
9. Fill in the highlighted placeholders in `web/privacy.html` and `web/terms.html` (your name, contact email, state,
   date) and have them reviewed.

For local testing, copy `web/config.example.js` to `web/config.js` (it's git-ignored) and serve the `web` folder.
After changing anything in `web/src`, run `npm run build:web` and commit the result; CI checks that you did.

## What the database enforces

- Signed-out visitors can't read anything. Signed-in members can read listings, interests, requests and members.
  Only the giver and receiver can read a pickup (the hold, its chat and its slot). Reports are visible to the reporter
  and organizers only.
- The browser can only create its own listings, interests, requests and reports, edit its own listings' descriptions,
  and take down its own open listings. A trigger checks each of these: banned items are refused, the points tier comes
  from the catalog (not the browser), the claim window is kept between 1 and 49 hours, and posting is rate-limited.
- Points, reliability, the monthly allowance and every pickup step (draw, claim, accept, pick a time, chat, pass,
  cancel, confirm) run as database functions. Nobody can edit a balance or mark an item received without paying.
- Chat hides phone numbers and links and blocks payment requests in the database, not the browser.
- Three reports from different people hide a listing or request until an organizer restores or confirms it.
  Organizers can also pause a member.
- Members can delete their account and everything about it, including their sign-in, from the Points page.

The catalog tiers and banned-item list in the database are generated from `packages/core`. After changing those,
run `npm run gen:rules` and re-run the schema; CI fails if they drift.

## Known gaps before a wide launch

- **No phone verification.** One person can make several email accounts and pass points between them. Fine among
  neighbors who know each other; add phone verification (Supabase supports SMS sign-in) before opening it up.
- **No recall lookup.** Listings in recall-prone categories tell receivers to check SaferProducts.gov, CPSC and NHTSA
  themselves and show the brand and model the giver entered. Nothing checks it automatically yet.
- **No photos.** The Give form no longer offers a photo field, because nothing stored the photos. Adding them needs
  Supabase Storage plus location-data stripping, and ideally face blurring.
- **No email or push notifications.** People see a win when they open the app.
- **Points history is visible to other members.** Fine for a small group; consider hiding it for a public launch.
- **The Amazon tag in `web/src/_data.js`** (`AMZ_TAG`) must be your own approved Associates tag.
