-- End-to-end checks for supabase/schema.sql. Run with `npm run test:db` (needs a local Postgres).
-- Each block signs in as someone, does what the app would do (or what an attacker would try), and asserts.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema t;
grant usage on schema t to authenticated, anon;
-- Run a statement and require it to fail with a message matching the pattern.
create function t.fails(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike p_like then raise exception 'expected error like "%" from: %  got: %', p_like, p_sql, sqlerrm; end if;
    return;
  end;
  raise exception 'expected an error like "%" from: %', p_like, p_sql;
end $$;
create function t.eq(p_got anyelement, p_want anyelement, p_what text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'FAIL %: got %, want %', p_what, p_got, p_want; end if;
end $$;
create function t.as(p_uid text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_uid, false)
$$;
-- Superuser peek, so assertions see the truth whatever the policies say.
create function t.m(p_uid text) returns jsonb language sql security definer as $$ select data from public.docs where col = 'members' and id = p_uid $$;
create function t.doc(p_col text, p_id text) returns jsonb language sql security definer as $$ select data from public.docs where col = p_col and id = p_id $$;
create function t.ago(p_col text, p_id text, p_key text) returns void language sql security definer as $$
  update public.docs set data = data || jsonb_build_object(p_key, public.now_ms() - 1000) where col = p_col and id = p_id
$$;
create function t.setm(p_uid text, p_patch jsonb) returns void language sql security definer as $$
  update public.docs set data = data || p_patch where col = 'members' and id = p_uid
$$;
grant execute on all functions in schema t to authenticated, anon;

\set G '00000000-0000-0000-0000-00000000000a'
\set A '00000000-0000-0000-0000-00000000000b'
\set B '00000000-0000-0000-0000-00000000000c'
\set C '00000000-0000-0000-0000-00000000000d'
\set ADMIN '00000000-0000-0000-0000-00000000000e'
insert into auth.users (id) values (:'G'), (:'A'), (:'B'), (:'C'), (:'ADMIN');

set role authenticated;

-- Joining ------------------------------------------------------------------------------------
select t.as(:'G');
select t.fails($$insert into docs (col, id, data) values ('listings', 'early', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"x","cat":"Sleep","mode":"Lottery"}')$$, '%Join Bumpalong first%');
select join_member('Gina G.', 'Maple Grove');
select join_member('Someone else', 'x');
select t.eq(t.m(:'G')->>'name', 'Gina G.', 'second join changes nothing');
select t.eq((t.m(:'G')->>'balance')::int, 300, 'starting balance');
select t.as(:'A'); select join_member('Ann A.', '');
select t.as(:'B'); select join_member('Bo B.', '');
select t.as(:'C'); select join_member('Cy C.', '');
select t.as(:'ADMIN'); select join_member('Admin', '');
reset role; select t.setm(:'ADMIN', '{"admin":true}'); set role authenticated;

-- Points can't be edited from the browser ---------------------------------------------------
select t.as(:'A');
update docs set data = data || '{"balance":99999}' where col = 'members' and id = :'A';
select t.eq((t.m(:'A')->>'balance')::int, 300, 'member update from browser has no effect');
select t.fails($$insert into docs (col, id, data) values ('members', 'fake', '{"balance":5000}')$$, '%row-level security%');
select t.fails($$select make_hold('x', 'y', 'z', 'w', '[]')$$, '%permission denied%');
select t.fails($$select close_hold('x', 'next', '', '')$$, '%permission denied%');
select t.fails($$select ensure_month('x')$$, '%permission denied%');
select t.fails($$select set_hidden('listings', 'x', true, 'me')$$, '%permission denied%');
select t.fails($$select moderate('listings', 'x', true)$$, '%Only admins%');
select t.fails($$select update_profile('', '')$$, '%display name%');
select update_profile('Ann Again', 'Oak Park');
select t.eq(t.m(:'A')->>'area', 'Oak Park', 'update_profile');
select t.eq((t.m(:'A')->>'balance')::int, 300, 'update_profile leaves points alone');

-- Listing ------------------------------------------------------------------------------------
select t.as(:'G');
select t.fails($$insert into docs (col, id, data) values ('listings', 'bad', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Crib bumper set","cat":"Sleep","sub":"Cribs","mode":"Lottery"}')$$, '%Crib bumpers%');
select t.fails($$insert into docs (col, id, data) values ('listings', 'bad2', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Drop-side crib","cat":"Sleep","sub":"Cribs","mode":"Lottery"}')$$, '%Drop-side%');
select t.fails($$insert into docs (col, id, data) values ('listings', 'bad3', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Thing","cat":"Spaceships","mode":"Lottery"}')$$, '%category%');
select t.fails($$insert into docs (col, id, data) values ('listings', 'spoof', '{"giverId":"00000000-0000-0000-0000-00000000000b","title":"Thing","cat":"Sleep","sub":"Cribs","mode":"Lottery"}')$$, '%own items%');
-- Pacifier clips are fine even though pacifiers aren't.
insert into docs (col, id, data) values ('listings', 'clip', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Pacifier clip","cat":"Toys and books","sub":"Rattles and teethers","mode":"First come"}');
-- The browser claims Large and an already-drawn status; the database sets the real values.
insert into docs (col, id, data) values ('listings', 'L1', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Uppababy stroller","cat":"Strollers and carriers","sub":"Full-size strollers","mode":"Lottery","closes":1,"status":"drawn","tier":"Small","round":7}');
insert into docs (col, id, data) values ('listings', 'bibs', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Bibs","cat":"Solids and mealtime","sub":"Bibs","mode":"Lottery","tier":"Large"}');
select t.eq(t.doc('listings', 'L1')->>'tier', 'Large', 'tier comes from the catalog');
select t.eq(t.doc('listings', 'bibs')->>'tier', 'Small', 'tier inflation ignored');
select t.eq(t.doc('listings', 'L1')->>'status', 'open', 'new listings start open');
select t.eq(t.doc('listings', 'L1')->>'round', '0', 'new listings start at round 0');
select t.eq((t.doc('listings', 'L1')->>'closes')::bigint > now_ms() + 3000 * 1000, true, 'claim window is at least an hour');
update docs set data = data || '{"desc":"Barely used"}' where col = 'listings' and id = 'L1';
select t.eq(t.doc('listings', 'L1')->>'desc', 'Barely used', 'giver edits details');
select t.fails($$update docs set data = data || '{"tier":"Small"}' where col = 'listings' and id = 'L1'$$, '%can be edited%');
select t.fails($$update docs set data = data || '{"status":"done"}' where col = 'listings' and id = 'L1'$$, '%taken down%');
select t.as(:'A');
update docs set data = data || '{"title":"mine now"}' where col = 'listings' and id = 'L1';
select t.eq(t.doc('listings', 'L1')->>'title', 'Uppababy stroller', 'others cannot edit a listing');

-- Interest and the draw --------------------------------------------------------------------
select t.as(:'G');
select t.fails($$insert into docs (col, id, data) values ('interests', 'L1__00000000-0000-0000-0000-00000000000a', '{"listingId":"L1","userId":"00000000-0000-0000-0000-00000000000a"}')$$, '%your own item%');
select t.as(:'A');
select t.fails($$insert into docs (col, id, data) values ('interests', 'L1__whatever', '{"listingId":"L1","userId":"00000000-0000-0000-0000-00000000000b"}')$$, '%Bad interest id%');
select t.fails($$insert into docs (col, id, data) values ('interests', 'clip__00000000-0000-0000-0000-00000000000b', '{"listingId":"clip","userId":"00000000-0000-0000-0000-00000000000b"}')$$, '%claimed, not drawn%');
insert into docs (col, id, data) values ('interests', 'L1__00000000-0000-0000-0000-00000000000b', '{"listingId":"L1","userId":"00000000-0000-0000-0000-00000000000b","chips":["First baby"]}');
select t.as(:'B');
insert into docs (col, id, data) values ('interests', 'L1__00000000-0000-0000-0000-00000000000c', '{"listingId":"L1","userId":"00000000-0000-0000-0000-00000000000c"}');
select t.as(:'C');
insert into docs (col, id, data) values ('interests', 'L1__00000000-0000-0000-0000-00000000000d', '{"listingId":"L1","userId":"00000000-0000-0000-0000-00000000000d"}');
select run_draw('L1');
select t.eq(t.doc('listings', 'L1')->>'status', 'open', 'no draw before the window closes');
reset role; select t.ago('listings', 'L1', 'closes'); set role authenticated;
select run_draw('L1');
select run_draw('L1');
select t.eq(t.doc('listings', 'L1')->>'status', 'drawn', 'draw ran');
select t.eq((select count(*) from t.doc('holds', 'hold_L1_0') x where x is not null)::int, 1, 'one hold');
select t.eq(jsonb_array_length(t.doc('holds', 'hold_L1_0')->'backups'), 2, 'two backups');
-- Who won is deterministic: lowest md5(listing:round:uid).
select t.eq(t.doc('holds', 'hold_L1_0')->>'receiverId',
  (select u from unnest(array[:'A', :'B', :'C']) u order by md5('L1:0:' || u) limit 1), 'winner is the lowest hash');

-- Holds are private and read-only ----------------------------------------------------------
select set_config('t.w', t.doc('holds', 'hold_L1_0')->>'receiverId', false);
select set_config('t.b1', t.doc('holds', 'hold_L1_0')->'backups'->>0, false);
select t.as(:'ADMIN');
select t.eq((select count(*) from docs where col = 'holds')::int, 0, 'outsiders cannot see holds');
select t.as(current_setting('t.w'));
select t.eq((select count(*) from docs where col = 'holds')::int, 1, 'winner sees the hold');
update docs set data = data || '{"state":"done"}' where col = 'holds';
select t.eq(t.doc('holds', 'hold_L1_0')->>'state', 'offered', 'hold update from browser has no effect');
select t.fails($$insert into docs (col, id, data) values ('holds', 'h2', '{}')$$, '%row-level security%');
select t.fails($$select confirm_received('hold_L1_0')$$, '%Accept the item first%');
select t.as(:'G');
select t.fails($$select accept_hold('hold_L1_0')$$, '%isn''t your pickup%');

-- The winner passes: it goes to the first backup, no penalty -------------------------------
select t.as(current_setting('t.w'));
select decline_hold('hold_L1_0');
select t.eq(t.doc('holds', 'hold_L1_0')->>'state', 'released', 'declined hold released');
select t.eq(t.doc('holds', 'hold_L1_0_n')->>'receiverId', current_setting('t.b1'), 'first backup gets it');
select t.eq((t.m(current_setting('t.w'))->>'reliability')::int, 80, 'passing in time has no penalty');

-- Backup accepts, picks a slot, chats, confirms ----------------------------------------------
select t.as(current_setting('t.b1'));
select accept_hold('hold_L1_0_n');
select t.fails($$select confirm_received('hold_L1_0_n')$$, '%pickup time%');
select pick_slot('hold_L1_0_n', 'Today 5:00 to 6:00 pm');
select send_message('hold_L1_0_n', 'Call me at (555) 123-4567 or see https://evil.example/x');
select send_message('hold_L1_0_n', 'Can you venmo me $20 for gas?');
select t.eq((t.doc('holds', 'hold_L1_0_n')->'messages'->-3->>'t'), 'Call me at [number hidden] or see [link hidden]', 'phone and link masked');
select t.eq((t.doc('holds', 'hold_L1_0_n')->'messages'->-1->>'t'), 'Payment requests aren''t allowed. Bumpalong is free.', 'payment blocked');
select t.as(:'G');
select send_message('hold_L1_0_n', 'Porch is the blue door.');
select t.eq((t.doc('holds', 'hold_L1_0_n')->'messages'->-1->>'by'), :'G', 'giver can chat');
select t.fails($$select confirm_received('hold_L1_0_n')$$, '%isn''t your pickup%');
select t.as(current_setting('t.b1'));
select confirm_received('hold_L1_0_n');
select confirm_received('hold_L1_0_n');
select t.eq((t.m(current_setting('t.b1'))->>'balance')::int, 0, 'receiver paid 300 for a Large item');
select t.eq((t.m(current_setting('t.b1'))->>'received')::int, 2, 'Large counts as 2');
select t.eq((t.m(current_setting('t.b1'))->>'reliability')::int, 83, 'reliability +3');
select t.eq((t.m(:'G')->>'balance')::int, 600, 'giver credited once');
select t.eq(jsonb_array_length(t.m(:'G')->'ledger'), 2, 'one ledger line for the giver');
select t.eq(t.doc('listings', 'L1')->>'status', 'done', 'listing done');
select t.fails($$select send_message('hold_L1_0_n', 'hi')$$, '%closed%');

-- Zero points: the free monthly allowance still works for Small, Large is refused -------------
select set_config('t.zero', current_setting('t.b1'), false);
select t.as(:'G');
insert into docs (col, id, data) values ('listings', 'S1', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Onesies","cat":"Clothing (preemie to 5T)","sub":"0 to 3 months","mode":"First come"}');
insert into docs (col, id, data) values ('listings', 'L2', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Crib","cat":"Sleep","sub":"Cribs","mode":"First come"}');
select t.as(current_setting('t.zero'));
select t.fails($$select claim_first_come('L2')$$, '%need 300 points%');
select t.eq(claim_first_come('S1'), true, 'claim with allowance');
select accept_hold('hold_S1_0'); select pick_slot('hold_S1_0', 'Tomorrow 9:00 to 10:00 am');
select t.eq(confirm_received('hold_S1_0'), 'Used your free allowance, no points spent.', 'allowance used');
select t.eq((t.m(current_setting('t.zero'))->>'floorSmall')::int, 1, 'one small allowance left');
select t.eq((t.m(current_setting('t.zero'))->>'balance')::int, 0, 'still zero points');
select t.eq((t.m(:'G')->>'balance')::int, 650, 'giver still earns from an allowance handoff');

-- First come can't be double claimed; giver can't claim their own ----------------------------
select t.as(:'G');
select t.fails($$select claim_first_come('clip')$$, '%own item%');
select set_config('t.other', (select u from unnest(array[:'A', :'B', :'C']) u where u <> current_setting('t.zero') limit 1), false);
select t.as(current_setting('t.other'));
select t.eq(claim_first_come('clip'), true, 'first claimer wins');
select t.as(:'ADMIN');
select t.eq(claim_first_come('clip'), false, 'second claimer gets nothing');

-- Monthly cap, and the reset on the 1st ------------------------------------------------------
reset role; select t.setm(:'ADMIN', '{"received":8}'); set role authenticated;
select t.as(:'ADMIN');
select t.fails($$insert into docs (col, id, data) values ('interests', 'bibs__00000000-0000-0000-0000-00000000000e', '{"listingId":"bibs","userId":"00000000-0000-0000-0000-00000000000e"}')$$, '%limit of 8%');
reset role; select t.setm(:'ADMIN', '{"month":"2000-01","floorSmall":0}'); set role authenticated;
select refresh_month();
select t.eq((t.m(:'ADMIN')->>'received')::int, 0, 'monthly reset');
select t.eq((t.m(:'ADMIN')->>'floorSmall')::int, 2, 'allowance refilled');

-- Cancelling after accepting costs reliability; not matching the listing reopens it -----------
select t.as(:'G');
insert into docs (col, id, data) values ('listings', 'M1', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Bouncer","cat":"Baby gear and play","sub":"Bouncers and rockers","mode":"First come"}');
select t.as(:'ADMIN');
select claim_first_come('M1'); select accept_hold('hold_M1_0');
select cancel_hold('hold_M1_0');
select t.eq((t.m(:'ADMIN')->>'reliability')::int, 77, 'cancel costs 3');
select t.eq(t.doc('listings', 'M1')->>'status', 'open', 'no backups for first come, so it reopens');
select t.eq(t.doc('listings', 'M1')->>'round', '1', 'new round');
select claim_first_come('M1'); select accept_hold('hold_M1_1'); select pick_slot('hold_M1_1', 'Today 7:00 to 8:00 pm');
select decline_at_pickup('hold_M1_1');
select t.eq((t.m(:'ADMIN')->>'reliability')::int, 77, 'declining at pickup has no penalty');
select t.eq(t.doc('listings', 'M1')->>'round', '2', 'reopened again');

-- Offers time out -----------------------------------------------------------------------------
select claim_first_come('M1');
select expire_hold('hold_M1_2');
select t.eq(t.doc('holds', 'hold_M1_2')->>'state', 'offered', 'cannot expire early');
reset role; update docs set data = data || jsonb_build_object('acceptBy', now_ms() - 1000) where col = 'holds' and id = 'hold_M1_2'; set role authenticated;
select t.fails($$select accept_hold('hold_M1_2')$$, '%ran out%');
select t.as(:'G');
select expire_hold('hold_M1_2');
select t.eq(t.doc('holds', 'hold_M1_2')->>'state', 'released', 'giver moves on an expired offer');
select t.eq(t.doc('listings', 'M1')->>'status', 'open', 'listing open again');

-- Listings with a pickup in progress can't be deleted; open ones can --------------------------
select t.as(:'G');
insert into docs (col, id, data) values ('listings', 'D1', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Bottle warmer","cat":"Bottles and formula","sub":"Bottle warmers","mode":"Lottery"}');
delete from docs where col = 'listings' and id = 'D1';
select t.eq(t.doc('listings', 'D1'), null, 'open listing deleted');
select t.fails($$delete from docs where col = 'listings' and id = 'L1'$$, '%pickup in progress%');

-- Requests --------------------------------------------------------------------------------------
select t.as(:'A');
select t.fails($$insert into docs (col, id, data) values ('requests', 'R0', '{"whoId":"00000000-0000-0000-0000-00000000000b","what":"Breastmilk please"}')$$, '%Breast milk%');
insert into docs (col, id, data) values ('requests', 'R1', '{"whoId":"00000000-0000-0000-0000-00000000000b","what":"Baby carrier","by":"This week"}');

-- Reports: three people hide a listing; reports are private; admins restore ------------------
select t.as(:'G');
insert into docs (col, id, data) values ('listings', 'X1', '{"giverId":"00000000-0000-0000-0000-00000000000a","title":"Swing","cat":"Baby gear and play","sub":"Swings","mode":"Lottery"}');
select t.as(:'A');
select t.fails($$insert into docs (col, id, data) values ('reports', 'spam', '{"reporterId":"00000000-0000-0000-0000-00000000000b","targetCol":"listings","targetId":"X1","reason":"x"}')$$, '%Bad report id%');
insert into docs (col, id, data) values ('reports', 'listings:X1:00000000-0000-0000-0000-00000000000b', '{"reporterId":"00000000-0000-0000-0000-00000000000b","targetCol":"listings","targetId":"X1","reason":"Looks recalled"}');
select t.as(:'B');
insert into docs (col, id, data) values ('reports', 'listings:X1:00000000-0000-0000-0000-00000000000c', '{"reporterId":"00000000-0000-0000-0000-00000000000c","targetCol":"listings","targetId":"X1","reason":"Recalled model"}');
select t.eq((select count(*) from docs where col = 'reports')::int, 1, 'you only see your own reports');
select t.eq(t.doc('listings', 'X1')->>'status', 'open', 'two reports do not hide');
select t.as(:'C');
insert into docs (col, id, data) values ('reports', 'listings:X1:00000000-0000-0000-0000-00000000000d', '{"reporterId":"00000000-0000-0000-0000-00000000000d","targetCol":"listings","targetId":"X1","reason":"Recall"}');
select t.eq(t.doc('listings', 'X1')->>'status', 'removed', 'three reports hide');
select t.as(:'ADMIN');
select t.eq((select count(*) from docs where col = 'reports')::int, 3, 'admins see every report');
select moderate('listings', 'X1', false);
select t.eq(t.doc('listings', 'X1')->>'status', 'open', 'admin restores');
select t.eq((select count(*) from docs where col = 'reports' and data->>'status' = 'open')::int, 0, 'reports closed');
select moderate('members', :'C', true);
select t.as(:'C');
select t.fails($$insert into docs (col, id, data) values ('requests', 'R9', '{"whoId":"00000000-0000-0000-0000-00000000000d","what":"Anything"}')$$, '%paused%');

-- Deleting an account -------------------------------------------------------------------------
select t.as(:'A');
select delete_my_account();
select t.eq(t.m(:'A'), null, 'member gone');
select t.eq(t.doc('requests', 'R1'), null, 'requests gone');
reset role;
select t.eq((select count(*) from auth.users where id = :'A')::int, 0, 'sign-in gone');

-- Signed-out visitors see nothing -------------------------------------------------------------
set role anon;
select t.fails($$select count(*) from docs$$, '%permission denied%');
reset role;

\echo 'schema tests passed'
