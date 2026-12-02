// Copies the catalog tiers and banned-item list from packages/core into supabase/schema.sql, so the database
// checks listings with exactly the rules the app and API use.
//   npm run build -w @bumpalong/core && node supabase/gen-rules.mjs          (rewrite schema.sql)
//   node supabase/gen-rules.mjs --check                                       (fail if it's out of date)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const core = await import(pathToFileURL(join(root, "../packages/core/dist/index.js")).href);
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

const tiers = {};
for (const c of core.CATALOG) {
  tiers[c.name] = { tier: c.tier, subs: Object.fromEntries(c.subcategories.map((s) => [s, core.SUBCATEGORY_TIER[s] ?? c.tier])) };
}
const banned = core.BANNED_PHRASES.map(([p, why]) => [p, why]);
const allowed = core.ALLOWED_PHRASES;

const sql = `-- BEGIN GENERATED RULES
-- Points tier for a category and item type, or null if they aren't in the catalog.
create or replace function public.tier_for(p_cat text, p_sub text) returns text language sql immutable as $$
  select case when p_sub is null or p_sub = '' then c->>'tier' else c->'subs'->>p_sub end
  from (select ${q(JSON.stringify(tiers))}::jsonb -> p_cat as c) x
$$;

-- Why an item can't be listed, or null. Same matching as findBannedPhrase in packages/core/src/safety.ts.
create or replace function public.banned_reason(p_text text) returns text language plpgsql immutable as $$
declare t text := regexp_replace(regexp_replace(lower(coalesce(p_text, '')), '[-_]+', ' ', 'g'), '\\s+', ' ', 'g'); r record;
begin
${allowed.map((a) => `  t := replace(t, ${q(a)}, ' ');`).join("\n")}
  for r in select * from (values
${banned.map(([p, why], i) => `    (${i}, ${q(p)}, ${q(why)})`).join(",\n")}
  ) b(n, phrase, why) order by n loop
    if position(r.phrase in t) > 0 then return r.why; end if;
  end loop;
  return null;
end $$;
-- END GENERATED RULES`;

const file = join(root, "schema.sql");
const cur = readFileSync(file, "utf8");
const next = cur.replace(/-- BEGIN GENERATED RULES[\s\S]*?-- END GENERATED RULES/, () => sql);
if (process.argv.includes("--check")) {
  if (next !== cur) { console.error("supabase/schema.sql is out of date. Run: node supabase/gen-rules.mjs"); process.exit(1); }
  console.log("schema.sql rules are up to date");
} else {
  writeFileSync(file, next);
  console.log("wrote generated rules into supabase/schema.sql");
}
