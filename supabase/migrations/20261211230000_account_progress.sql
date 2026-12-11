create table public.account_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  progress jsonb not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint account_progress_object check (jsonb_typeof(progress) = 'object'),
  constraint account_progress_size check (pg_column_size(progress) <= 524288)
);

alter table public.account_progress enable row level security;

create policy "Users can read their own account progress"
  on public.account_progress
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.account_progress from anon, authenticated;
grant select on public.account_progress to authenticated;

comment on table public.account_progress is
  'Private account-scoped game progress. Never use client-synchronized values as authoritative public leaderboard data.';

create function public.load_my_account_progress(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_progress jsonb;
  v_revision bigint;
  v_updated_at timestamptz;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'account_progress_user_mismatch' using errcode = '42501';
  end if;

  select progress, revision, updated_at
    into v_progress, v_revision, v_updated_at
    from public.account_progress
    where user_id = auth.uid();

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'progress', v_progress,
    'revision', v_revision,
    'updated_at', v_updated_at
  );
end;
$$;

create function public.save_my_account_progress(
  p_user_id uuid,
  p_progress jsonb,
  p_expected_revision bigint
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_revision bigint;
  v_profile jsonb;
  v_totals jsonb;
  v_current_progress jsonb;
  v_entry jsonb;
  v_key text;
  v_inserted integer;
  v_country_count integer;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'account_progress_user_mismatch' using errcode = '42501';
  end if;

  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'account_progress_invalid_revision' using errcode = '22023';
  end if;
  if p_progress is null
    or jsonb_typeof(p_progress) is distinct from 'object'
    or p_progress ? 'user_id'
    or p_progress->>'version' is distinct from '1'
    or jsonb_typeof(p_progress->'profile') is distinct from 'object'
    or jsonb_typeof(p_progress->'settings') is distinct from 'object'
    or pg_column_size(p_progress) > 524288 then
    raise exception 'account_progress_invalid_document' using errcode = '22023';
  end if;

  v_profile := p_progress->'profile';
  v_totals := v_profile->'totals';
  if jsonb_typeof(v_profile->'name') is distinct from 'string'
    or jsonb_typeof(v_profile->'xp') is distinct from 'number'
    or jsonb_typeof(v_totals) is distinct from 'object'
    or jsonb_typeof(v_profile->'history') is distinct from 'array'
    or jsonb_typeof(v_profile->'perCountry') is distinct from 'object' then
    raise exception 'account_progress_invalid_profile' using errcode = '22023';
  end if;

  select count(*) into v_country_count from jsonb_object_keys(v_profile->'perCountry');
  if (v_profile->>'xp')::numeric < 0 or (v_profile->>'xp')::numeric > 1000000000000
    or jsonb_array_length(v_profile->'history') > 300
    or v_country_count > 500 then
    raise exception 'account_progress_invalid_profile' using errcode = '22023';
  end if;

  foreach v_key in array array['questions', 'correct', 'wrong', 'bestStreak', 'bestScore', 'timeSum', 'timeCount']
  loop
    if jsonb_typeof(v_totals->v_key) is distinct from 'number' then
      raise exception 'account_progress_invalid_totals' using errcode = '22023';
    end if;
    if (v_totals->>v_key)::numeric < 0 or (v_totals->>v_key)::numeric > 1000000000000 then
      raise exception 'account_progress_invalid_totals' using errcode = '22023';
    end if;
  end loop;

  for v_entry in select value from jsonb_array_elements(v_profile->'history')
  loop
    if jsonb_typeof(v_entry) is distinct from 'object'
      or jsonb_typeof(v_entry->'score') is distinct from 'number'
      or jsonb_typeof(v_entry->'correct') is distinct from 'number'
      or jsonb_typeof(v_entry->'wrong') is distinct from 'number' then
      raise exception 'account_progress_invalid_history' using errcode = '22023';
    end if;
    if (v_entry->>'score')::numeric < 0 or (v_entry->>'score')::numeric > 1000000000
      or (v_entry->>'correct')::numeric < 0 or (v_entry->>'correct')::numeric > 500
      or (v_entry->>'wrong')::numeric < 0 or (v_entry->>'wrong')::numeric > 500 then
      raise exception 'account_progress_invalid_history' using errcode = '22023';
    end if;
  end loop;

  insert into public.account_progress (user_id, progress, revision)
    values (auth.uid(), p_progress, 1)
    on conflict (user_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 1 then
    if p_expected_revision <> 0 then
      raise exception 'account_progress_conflict' using errcode = '40001';
    end if;
    return 1;
  end if;

  select revision, progress into v_revision, v_current_progress
    from public.account_progress
    where user_id = auth.uid()
    for update;

  if v_revision is distinct from p_expected_revision then
    if v_revision > p_expected_revision and v_current_progress = p_progress then
      return v_revision;
    end if;
    raise exception 'account_progress_conflict' using errcode = '40001';
  end if;

  update public.account_progress
    set progress = p_progress,
        revision = v_revision + 1,
        updated_at = now()
    where user_id = auth.uid()
    returning revision into v_revision;

  return v_revision;
end;
$$;

revoke all on function public.load_my_account_progress(uuid) from public, anon;
revoke all on function public.save_my_account_progress(uuid, jsonb, bigint) from public, anon;
grant execute on function public.load_my_account_progress(uuid) to authenticated;
grant execute on function public.save_my_account_progress(uuid, jsonb, bigint) to authenticated;
