-- Lineup corrections for finalized gameweeks.
--
-- Teams sometimes miss a lineup change and the league fixes the recorded
-- gameweek by hand. This adds the audit trail and the single transactional
-- write path used by the admin "Corrections" page (src/app/api/admin/
-- correct-lineup). A finalized gameweek is never rebuilt by the sync — it only
-- refreshes points on the rows already recorded — so a correction made here is
-- durable.

create table public.gameweek_corrections (
  id            uuid primary key default gen_random_uuid(),
  gameweek      integer not null,
  team_id       uuid not null references public.teams(id),
  performed_by  uuid references public.profiles(id),
  reason        text not null check (length(btrim(reason)) >= 5),
  total_before  integer not null,
  total_after   integer not null,
  -- Per-player snapshots of the rows this correction rewrote.
  before_rows   jsonb not null,
  after_rows    jsonb not null,
  created_at    timestamptz not null default now()
);

create index gameweek_corrections_created_at_idx on public.gameweek_corrections (created_at desc);

alter table public.gameweek_corrections enable row level security;

-- Readable by admin / auction master only. There is deliberately NO write
-- policy: rows are only ever inserted by rpc_correct_gameweek_lineup, called
-- from the server with the service role.
create policy "AM and admin read corrections" on public.gameweek_corrections
  for select to authenticated
  using (get_my_role() in ('admin', 'auction_master'));

grant select, insert, update, delete on public.gameweek_corrections to authenticated, anon, service_role;

-- Applies an already-computed lineup to one team's recorded gameweek, atomically.
--
-- p_rows is the output of buildCorrection (src/lib/gameweek-correction.ts): one
-- object per recorded player with slot_type, bench_order, counted,
-- was_subbed_in, subbed_out_player_id, is_captain and points. All scoring rules
-- live in that TypeScript; this function only guards and writes.
create or replace function public.rpc_correct_gameweek_lineup(
  p_gameweek       int,
  p_team_id        uuid,
  p_rows           jsonb,
  p_expected_total int,
  p_performed_by   uuid,
  p_reason         text
) returns table(old_total int, new_total int) as $$
declare
  v_existing int;
  v_matched  int;
  v_before   jsonb;
  v_after    jsonb;
  v_old      int;
  v_new      int;
begin
  -- The real gate (the page and API check too, but this is the one that counts):
  -- an unfinalized gameweek is still rebuilt from live squads by the sync, so
  -- editing it here would be silently overwritten.
  if not exists (select 1 from public.gameweek_scoring_status where gameweek = p_gameweek) then
    raise exception 'Gameweek % is not finalized — change the live squad instead.', p_gameweek;
  end if;

  -- Serialise against a concurrent correction or points refresh on the same rows.
  perform 1 from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null
    for update;

  select count(*) into v_existing from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null;
  if v_existing = 0 then
    raise exception 'No recorded lineup for that team and gameweek.';
  end if;

  if exists (
    select 1 from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null and is_simulated
  ) then
    raise exception 'Simulated gameweek rows cannot be corrected.';
  end if;

  select coalesce(sum(points) filter (where counted), 0) into v_old
    from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null;

  -- Optimistic concurrency: refuse if the score moved since the admin previewed it.
  if p_expected_total is not null and v_old <> p_expected_total then
    raise exception 'The recorded score changed since this page loaded (now %, expected %). Reload and try again.', v_old, p_expected_total;
  end if;

  -- The correction must cover exactly the recorded squad: every player once,
  -- none added, none missing.
  select count(distinct r.player_id) into v_matched
    from jsonb_to_recordset(p_rows) as r(player_id int)
    join public.gameweek_points gp
      on gp.player_id = r.player_id and gp.team_id = p_team_id and gp.gameweek = p_gameweek;
  if jsonb_array_length(p_rows) <> v_existing or v_matched <> v_existing then
    raise exception 'The corrected lineup must cover exactly the % players recorded for this gameweek.', v_existing;
  end if;

  select jsonb_agg(jsonb_build_object(
           'player_id', player_id, 'slot_type', slot_type, 'bench_order', bench_order,
           'counted', counted, 'was_subbed_in', was_subbed_in,
           'subbed_out_player_id', subbed_out_player_id, 'is_captain', is_captain, 'points', points
         ) order by player_id)
    into v_before
    from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null;

  update public.gameweek_points gp
    set slot_type            = r.slot_type,
        bench_order          = r.bench_order,
        counted              = r.counted,
        was_subbed_in        = r.was_subbed_in,
        subbed_out_player_id = r.subbed_out_player_id,
        is_captain           = r.is_captain,
        points               = r.points
    from jsonb_to_recordset(p_rows) as r(
      player_id int, slot_type text, bench_order int, counted boolean,
      was_subbed_in boolean, subbed_out_player_id int, is_captain boolean, points int
    )
    where gp.team_id = p_team_id and gp.gameweek = p_gameweek and gp.player_id = r.player_id;

  select coalesce(sum(points) filter (where counted), 0),
         jsonb_agg(jsonb_build_object(
           'player_id', player_id, 'slot_type', slot_type, 'bench_order', bench_order,
           'counted', counted, 'was_subbed_in', was_subbed_in,
           'subbed_out_player_id', subbed_out_player_id, 'is_captain', is_captain, 'points', points
         ) order by player_id)
    into v_new, v_after
    from public.gameweek_points
    where team_id = p_team_id and gameweek = p_gameweek and player_id is not null;

  insert into public.gameweek_corrections
    (gameweek, team_id, performed_by, reason, total_before, total_after, before_rows, after_rows)
  values
    (p_gameweek, p_team_id, p_performed_by, p_reason, v_old, v_new, v_before, v_after);

  old_total := v_old;
  new_total := v_new;
  return next;
end;
$$ language plpgsql;

-- Server-only, like every rpc_* function (see CLAUDE.md → Database migrations).
revoke execute on function public.rpc_correct_gameweek_lineup(int, uuid, jsonb, int, uuid, text) from public, anon, authenticated;
grant execute on function public.rpc_correct_gameweek_lineup(int, uuid, jsonb, int, uuid, text) to service_role;
