create table public.friend_duels (
  id uuid primary key default gen_random_uuid(),
  challenger uuid not null references public.profiles(id) on delete cascade,
  challenged uuid not null references public.profiles(id) on delete cascade,
  duration integer not null check (duration in (30, 60, 90, 120)),
  region text not null check (region in ('ALL', 'EU', 'AS', 'AF', 'AM', 'OC')),
  questions text[] not null check (cardinality(questions) > 0),
  status text not null default 'pending' check (status in ('pending', 'running', 'finished', 'declined', 'cancelled', 'expired', 'forfeited')),
  forfeited_by uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  starts_at timestamptz,
  ends_at timestamptz,
  check (challenger <> challenged),
  check (forfeited_by is null or forfeited_by in (challenger, challenged))
);

create table public.friend_duel_players (
  duel_id uuid not null references public.friend_duels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  active boolean not null default true,
  question_index integer not null default 0 check (question_index >= 0),
  score integer not null default 0 check (score >= 0 and score <= question_index),
  last_answer_at timestamptz,
  primary key (duel_id, user_id)
);

create unique index friend_duel_players_one_active on public.friend_duel_players(user_id) where active;
create index friend_duel_players_user_history on public.friend_duel_players(user_id, duel_id);
alter table public.friend_duels enable row level security;
alter table public.friend_duel_players enable row level security;
revoke all on public.friend_duels, public.friend_duel_players from public, anon, authenticated;

create function public.friend_duel_pool(p_region text) returns text[]
language sql immutable set search_path = pg_catalog
as $$
  select array_agg(code)
  from (values
    ('EU', 'al ad at by be ba bg hr cy cz dk ee fi fr de gr hu is ie it xk lv li lt lu mt md mc me nl mk no pl pt ro ru sm rs sk si es se ch ua gb va'),
    ('AS', 'af am az bh bd bt bn kh cn ge in id ir iq il jp jo kz kw kg la lb my mv mn mm np kp om pk ps ph qa sa sg kr lk sy tw tj th tl tr tm ae uz vn ye'),
    ('AF', 'dz ao bj bw bf bi cv cm cf td km cg cd ci dj gq er sz et ga gm gh gn gw ke ls lr ly mg mw ml mr mu ma mz na ne ng rw st sn sc sl so za ss sd tz tg tn ug zm zw eg'),
    ('AM', 'ag bs bb bz ca cr cu dm do sv gd gt ht hn jm mx ni pa kn lc vc tt us ar bo br cl co ec gy py pe sr uy ve'),
    ('OC', 'au fj ki mh fm nr nz pw pg ws sb to tv vu')
  ) as regions(region, codes)
  cross join lateral unnest(string_to_array(codes, ' ')) as code
  where p_region = 'ALL' or region = p_region;
$$;
revoke all on function public.friend_duel_pool(text) from public, anon, authenticated;

create function public.friend_duel_answers() returns jsonb
language sql immutable set search_path = pg_catalog
as $$
  select '{"al":["albanien","albania"],"ad":["andorra"],"at":["oesterreich","austria"],"by":["belarus","weissrussland","byelorussia"],"be":["belgien","belgium"],"ba":["bosnien and herzegowina","bosnia and herzegovina","bosnien","bosnia","bosnien herzegowina"],"bg":["bulgarien","bulgaria"],"hr":["kroatien","croatia"],"cy":["zypern","cyprus","kypros"],"cz":["tschechien","czechia","czech republic","tschechische republik"],"dk":["daenemark","denmark"],"ee":["estland","estonia"],"fi":["finnland","finland"],"fr":["frankreich","france"],"de":["deutschland","germany"],"gr":["griechenland","greece"],"hu":["ungarn","hungary"],"is":["island","iceland"],"ie":["irland","ireland","republic of ireland"],"it":["italien","italy"],"xk":["kosovo"],"lv":["lettland","latvia"],"li":["liechtenstein"],"lt":["litauen","lithuania"],"lu":["luxemburg","luxembourg"],"mt":["malta"],"md":["moldau","moldova","moldawien","republik moldau"],"mc":["monaco"],"me":["montenegro"],"nl":["niederlande","netherlands","holland"],"mk":["nordmazedonien","north macedonia","mazedonien","macedonia"],"no":["norwegen","norway"],"pl":["polen","poland"],"pt":["portugal"],"ro":["rumaenien","romania"],"ru":["russland","russia","russian federation","russische foederation"],"sm":["san marino"],"rs":["serbien","serbia"],"sk":["slowakei","slovakia"],"si":["slowenien","slovenia"],"es":["spanien","spain"],"se":["schweden","sweden"],"ch":["schweiz","switzerland"],"ua":["ukraine"],"gb":["vereinigtes koenigreich","united kingdom","uk","grossbritannien","great britain","england","britain"],"va":["vatikanstadt","vatican city","vatikan","vatican","heiliger stuhl"],"af":["afghanistan"],"am":["armenien","armenia"],"az":["aserbaidschan","azerbaijan","aserbaidshan"],"bh":["bahrain"],"bd":["bangladesch","bangladesh"],"bt":["bhutan"],"bn":["brunei","brunei darussalam"],"kh":["kambodscha","cambodia"],"cn":["china","volksrepublik china","pr china"],"ge":["georgien","georgia"],"in":["indien","india"],"id":["indonesien","indonesia"],"ir":["iran"],"iq":["irak","iraq"],"il":["israel"],"jp":["japan"],"jo":["jordanien","jordan"],"kz":["kasachstan","kazakhstan"],"kw":["kuwait"],"kg":["kirgisistan","kyrgyzstan","kirgistan","kirgisien","kyrgyz republic"],"la":["laos"],"lb":["libanon","lebanon"],"my":["malaysia"],"mv":["malediven","maldives"],"mn":["mongolei","mongolia"],"mm":["myanmar","burma","birma"],"np":["nepal"],"kp":["nordkorea","north korea"],"om":["oman"],"pk":["pakistan"],"ps":["palaestina","palestine","state of palestine"],"ph":["philippinen","philippines"],"qa":["katar","qatar"],"sa":["saudi arabien","saudi arabia"],"sg":["singapur","singapore"],"kr":["suedkorea","south korea"],"lk":["sri lanka","ceylon"],"sy":["syrien","syria"],"tw":["taiwan"],"tj":["tadschikistan","tajikistan","tadjikistan"],"th":["thailand"],"tl":["osttimor","timor leste","east timor"],"tr":["tuerkei","turkey","turkiye","tuerkiye"],"tm":["turkmenistan"],"ae":["vereinigte arabische emirate","united arab emirates","uae","vae","emirate"],"uz":["usbekistan","uzbekistan"],"vn":["vietnam"],"ye":["jemen","yemen"],"dz":["algerien","algeria"],"ao":["angola"],"bj":["benin"],"bw":["botsuana","botswana"],"bf":["burkina faso"],"bi":["burundi"],"cv":["kap verde","cape verde","kapverden","cabo verde","cape verde islands"],"cm":["kamerun","cameroon"],"cf":["zentralafrikanische republik","central african republic","zentralafrika"],"td":["tschad","chad"],"km":["komoren","comoros"],"cg":["republik kongo","republic of congo","kongo brazzaville","congo brazzaville"],"cd":["demokratische republik kongo","dr congo","drc","kongo kinshasa","congo kinshasa","democratic republic of congo","dr kongo"],"ci":["elfenbeinkueste","ivory coast","cote d ivoire"],"dj":["dschibuti","djibouti"],"gq":["aequatorialguinea","equatorial guinea"],"er":["eritrea"],"sz":["eswatini","swaziland","swasiland"],"et":["aethiopien","ethiopia"],"ga":["gabun","gabon"],"gm":["gambia"],"gh":["ghana"],"gn":["guinea"],"gw":["guinea bissau"],"ke":["kenia","kenya"],"ls":["lesotho"],"lr":["liberia"],"ly":["libyen","libya"],"mg":["madagaskar","madagascar"],"mw":["malawi"],"ml":["mali"],"mr":["mauretanien","mauritania"],"mu":["mauritius"],"ma":["marokko","morocco"],"mz":["mosambik","mozambique","mocambique"],"na":["namibia"],"ne":["niger"],"ng":["nigeria"],"rw":["ruanda","rwanda"],"st":["sao tome and principe","sao tome"],"sn":["senegal"],"sc":["seychellen","seychelles"],"sl":["sierra leone"],"so":["somalia"],"za":["suedafrika","south africa"],"ss":["suedsudan","south sudan"],"sd":["sudan"],"tz":["tansania","tanzania"],"tg":["togo"],"tn":["tunesien","tunisia"],"ug":["uganda"],"zm":["sambia","zambia"],"zw":["simbabwe","zimbabwe"],"eg":["aegypten","egypt"],"ag":["antigua and barbuda","antigua"],"bs":["bahamas"],"bb":["barbados"],"bz":["belize"],"ca":["kanada","canada"],"cr":["costa rica"],"cu":["kuba","cuba"],"dm":["dominica"],"do":["dominikanische republik","dominican republic","dom rep"],"sv":["el salvador"],"gd":["grenada"],"gt":["guatemala"],"ht":["haiti"],"hn":["honduras"],"jm":["jamaika","jamaica"],"mx":["mexiko","mexico"],"ni":["nicaragua"],"pa":["panama"],"kn":["saint kitts and nevis"],"lc":["saint lucia"],"vc":["saint vincent and grenadinen","saint vincent and grenadines"],"tt":["trinidad and tobago","trinidad"],"us":["vereinigte staaten","united states","usa","us","amerika","united states of america","vereinigte staaten von amerika"],"ar":["argentinien","argentina"],"bo":["bolivien","bolivia"],"br":["brasilien","brazil"],"cl":["chile"],"co":["kolumbien","colombia"],"ec":["ecuador"],"gy":["guyana"],"py":["paraguay"],"pe":["peru"],"sr":["suriname"],"uy":["uruguay"],"ve":["venezuela"],"au":["australien","australia"],"fj":["fidschi","fiji"],"ki":["kiribati"],"mh":["marshallinseln","marshall islands"],"fm":["mikronesien","micronesia","foederierte staaten von mikronesien"],"nr":["nauru"],"nz":["neuseeland","new zealand"],"pw":["palau"],"pg":["papua neuguinea","papua new guinea"],"ws":["samoa"],"sb":["salomonen","solomon islands","salomon inseln"],"to":["tonga"],"tv":["tuvalu"],"vu":["vanuatu"]}'::jsonb;
$$;
revoke all on function public.friend_duel_answers() from public, anon, authenticated;

create function public.friend_duel_refresh(p_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  duel public.friend_duels%rowtype;
  next_status text;
begin
  select * into duel from public.friend_duels where id = p_id;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(least(duel.challenger, duel.challenged)::text || ':' || greatest(duel.challenger, duel.challenged)::text, 0));
  select * into duel from public.friend_duels where id = p_id for update;
  if not found or duel.status not in ('pending', 'running') then return; end if;
  if not exists (
    select 1 from public.friend_relations r
    where r.user_low = least(duel.challenger, duel.challenged)
      and r.user_high = greatest(duel.challenger, duel.challenged) and r.status = 'accepted'
  ) or exists (
    select 1 from public.friend_blocks b
    where (b.blocker = duel.challenger and b.blocked = duel.challenged)
       or (b.blocker = duel.challenged and b.blocked = duel.challenger)
  ) then
    next_status := 'cancelled';
  elsif duel.status = 'pending' and duel.created_at <= clock_timestamp() - interval '2 minutes' then
    next_status := 'expired';
  elsif duel.status = 'running' and clock_timestamp() >= duel.ends_at then
    next_status := 'finished';
  end if;
  if next_status is not null then
    update public.friend_duels set status = next_status where id = p_id;
    update public.friend_duel_players set active = false where duel_id = p_id;
  end if;
end;
$$;
revoke all on function public.friend_duel_refresh(uuid) from public, anon, authenticated;

create function public.friend_duel_create(p_target uuid, p_duration integer, p_region text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  old_id uuid;
  new_id uuid;
  pool text[];
begin
  if p_target is null or p_target = actor or p_duration not in (30, 60, 90, 120)
    or p_region not in ('ALL', 'EU', 'AS', 'AF', 'AM', 'OC') then
    raise exception 'Ungültige Duelleinstellungen.';
  end if;
  if not public.friend_consume_limit(actor, 'duel', 20, interval '1 minute') then
    raise exception 'Zu viele Duellanfragen. Bitte versuche es später erneut.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(least(actor, p_target)::text, 483));
  perform pg_advisory_xact_lock(hashtextextended(greatest(actor, p_target)::text, 483));
  perform pg_advisory_xact_lock(hashtextextended(least(actor, p_target)::text || ':' || greatest(actor, p_target)::text, 0));
  for old_id in select distinct duel_id from public.friend_duel_players
    where user_id in (actor, p_target) and active order by duel_id
  loop
    perform public.friend_duel_refresh(old_id);
  end loop;
  if not exists (
    select 1 from public.friend_relations r
    join auth.users u on u.id = p_target and not u.is_anonymous
    where r.user_low = least(actor, p_target) and r.user_high = greatest(actor, p_target) and r.status = 'accepted'
  ) or exists (
    select 1 from public.friend_blocks b
    where (b.blocker = actor and b.blocked = p_target) or (b.blocker = p_target and b.blocked = actor)
  ) then
    raise exception 'Du kannst nur nicht blockierte Freunde herausfordern.';
  end if;
  if exists (select 1 from public.friend_duel_players where user_id in (actor, p_target) and active) then
    raise exception 'Ein Spieler hat bereits ein offenes Duell.';
  end if;
  select array_agg(code order by random()) into pool from unnest(public.friend_duel_pool(p_region)) as code;
  insert into public.friend_duels(challenger, challenged, duration, region, questions)
  values (actor, p_target, p_duration, p_region, pool) returning id into new_id;
  insert into public.friend_duel_players(duel_id, user_id) values (new_id, actor), (new_id, p_target);
  return new_id;
end;
$$;

create function public.friend_duel_action(p_id uuid, p_action text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  duel public.friend_duels%rowtype;
  start_time timestamptz;
begin
  if not exists (select 1 from public.friend_duel_players where duel_id = p_id and user_id = actor) then
    raise exception 'Duell nicht verfügbar.';
  end if;
  perform public.friend_duel_refresh(p_id);
  select * into duel from public.friend_duels where id = p_id for update;
  if p_action = 'accept' and duel.status = 'pending' and duel.challenged = actor then
    start_time := clock_timestamp() + interval '5 seconds';
    update public.friend_duels set status = 'running', starts_at = start_time,
      ends_at = start_time + make_interval(secs => duration) where id = p_id;
    return 'ok';
  elsif p_action = 'decline' and duel.status = 'pending' and duel.challenged = actor then
    update public.friend_duels set status = 'declined' where id = p_id;
  elsif p_action = 'cancel' and duel.status = 'pending' and duel.challenger = actor then
    update public.friend_duels set status = 'cancelled' where id = p_id;
  elsif p_action = 'forfeit' and duel.status = 'running' then
    update public.friend_duels set status = 'forfeited', forfeited_by = actor where id = p_id;
  else
    return 'unavailable';
  end if;
  update public.friend_duel_players set active = false where duel_id = p_id;
  return 'ok';
end;
$$;

create function public.friend_duel_answer(p_id uuid, p_index integer, p_answer text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  duel public.friend_duels%rowtype;
  player public.friend_duel_players%rowtype;
  v_now timestamptz;
  correct boolean;
begin
  if not exists (select 1 from public.friend_duel_players where duel_id = p_id and user_id = actor) then
    raise exception 'Duell nicht verfügbar.';
  end if;
  perform public.friend_duel_refresh(p_id);
  select * into duel from public.friend_duels where id = p_id for update;
  select * into player from public.friend_duel_players where duel_id = p_id and user_id = actor for update;
  v_now := clock_timestamp();
  if duel.status <> 'running' or v_now < duel.starts_at or v_now >= duel.ends_at then return 'unavailable'; end if;
  if p_index is null or p_index <> player.question_index or p_answer is null or length(p_answer) not between 1 and 120 then return 'invalid'; end if;
  if player.last_answer_at is not null and v_now < player.last_answer_at + interval '300 milliseconds' then return 'too_fast'; end if;
  correct := p_answer <> duel.questions[(player.question_index % cardinality(duel.questions)) + 1]
    and coalesce((public.friend_duel_answers()->duel.questions[(player.question_index % cardinality(duel.questions)) + 1]) ? p_answer, false);
  update public.friend_duel_players set question_index = question_index + 1,
    score = score + case when correct then 1 else 0 end, last_answer_at = v_now
  where duel_id = p_id and user_id = actor;
  return case when correct then 'correct' else 'incorrect' end;
end;
$$;

create function public.friend_duel_state(p_id uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  duel public.friend_duels%rowtype;
  me public.friend_duel_players%rowtype;
  opponent public.friend_duel_players%rowtype;
  opponent_name text;
  winner uuid;
  v_now timestamptz;
  visible boolean;
begin
  if not exists (select 1 from public.friend_duel_players where duel_id = p_id and user_id = actor) then
    raise exception 'Duell nicht verfügbar.';
  end if;
  perform public.friend_duel_refresh(p_id);
  select * into duel from public.friend_duels where id = p_id;
  select * into me from public.friend_duel_players where duel_id = p_id and user_id = actor;
  select * into opponent from public.friend_duel_players where duel_id = p_id and user_id <> actor;
  select exists (
    select 1 from public.friend_relations r
    where r.user_low = least(actor, opponent.user_id) and r.user_high = greatest(actor, opponent.user_id)
      and r.status = 'accepted'
  ) and not exists (
    select 1 from public.friend_blocks b
    where (b.blocker = actor and b.blocked = opponent.user_id) or (b.blocker = opponent.user_id and b.blocked = actor)
  ) into visible;
  if visible then
    select username into opponent_name from public.profiles where id = opponent.user_id;
  else
    opponent_name := 'Profil nicht verfügbar';
  end if;
  v_now := clock_timestamp();
  if duel.status = 'finished' and me.score <> opponent.score then
    winner := case when me.score > opponent.score then actor else opponent.user_id end;
  elsif duel.status = 'forfeited' then
    winner := case when duel.forfeited_by = actor then opponent.user_id else actor end;
  end if;
  return jsonb_build_object(
    'id', duel.id, 'status', duel.status, 'is_challenger', duel.challenger = actor,
    'opponent_id', case when visible then opponent.user_id else null end, 'opponent_name', opponent_name,
    'duration', duel.duration, 'region', duel.region, 'created_at', duel.created_at,
    'starts_at', duel.starts_at, 'ends_at', duel.ends_at, 'server_now', v_now,
    'my_score', me.score, 'opponent_score', opponent.score, 'question_index', me.question_index,
    'flag', case when duel.status = 'running' and v_now >= duel.starts_at
      then duel.questions[(me.question_index % cardinality(duel.questions)) + 1] else null end,
    'result', case when winner is null then null when winner = actor then 'won' else 'lost' end
  );
end;
$$;

create function public.friend_duel_list() returns setof jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  item uuid;
begin
  for item in
    select p.duel_id from public.friend_duel_players p join public.friend_duels d on d.id = p.duel_id
    where p.user_id = actor and (p.active or d.created_at > clock_timestamp() - interval '1 day')
    order by d.created_at desc limit 20
  loop
    return next public.friend_duel_state(item);
  end loop;
end;
$$;

revoke all on function public.friend_duel_create(uuid, integer, text), public.friend_duel_action(uuid, text),
  public.friend_duel_answer(uuid, integer, text), public.friend_duel_state(uuid), public.friend_duel_list()
  from public, anon;
grant execute on function public.friend_duel_create(uuid, integer, text), public.friend_duel_action(uuid, text),
  public.friend_duel_answer(uuid, integer, text), public.friend_duel_state(uuid), public.friend_duel_list()
  to authenticated;
