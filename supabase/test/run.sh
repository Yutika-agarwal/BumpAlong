#!/usr/bin/env bash
# Loads supabase/schema.sql into a fresh database (twice, to prove it can be re-run) and runs the checks.
# Uses the usual libpq settings (PGHOST, PGUSER, PGPASSWORD...). The user must be able to create databases.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${BUMPALONG_TEST_DB:-bumpalong_test}"
dropdb --if-exists "$DB" >/dev/null 2>&1 || true
createdb "$DB"
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>&1 | grep -vE 'NOTICE|wal_level|HINT|^$' || true; }
out=$(run -f supabase/test/supabase-stub.sql -f supabase/schema.sql -f supabase/schema.sql -f supabase/test/schema.test.sql)
echo "$out" | grep -v '^ *$' | grep -vE '^-+$|^\(1 row\)|^ *(set_config|join_member|run_draw|eq|fails|as|setm|ago|accept_hold|pick_slot|send_message|decline_hold|confirm_received|claim_first_come|refresh_month|cancel_hold|decline_at_pickup|expire_hold|moderate|delete_my_account|update_profile) *$|^ *[0-9a-f-]{36} *$|^ *t *$|^ *f *$|^ *(Used your|[0-9]+ points|Already)' || true
echo "$out" | grep -q 'schema tests passed' || { echo "schema tests FAILED"; exit 1; }
dropdb "$DB"
