-- The public leaderboard UI is disabled. Its old RPC would otherwise bypass
-- the exact-username search limit and friendship blocking.
revoke execute on function public.get_leaderboard_page(text, text, text, integer, integer)
  from public, anon, authenticated;

alter policy "Public profiles are readable" on public.profiles
  using ((select auth.uid()) = id);
revoke select on public.profiles from public, anon;

create or replace view public.public_profiles
with (security_barrier = true)
as
select p.id, p.username, p.avatar_key, p.created_at,
  s.games_played, s.total_points, s.best_score, s.total_correct, s.total_answers,
  case when s.total_answers = 0 then 0::numeric
    else round(s.total_correct::numeric / s.total_answers::numeric, 4) end as accuracy,
  cardinality(s.countries_played) as countries_played, p.avatar_path
from public.profiles p
join public.profile_stats s on s.user_id = p.id
where p.id = (select auth.uid())
   or (
     exists (select 1 from auth.users u where u.id = (select auth.uid()) and not u.is_anonymous)
     and exists (
       select 1 from public.friend_relations r
       where r.user_low = least((select auth.uid()), p.id)
         and r.user_high = greatest((select auth.uid()), p.id)
         and r.status = 'accepted'
     )
     and not exists (
       select 1 from public.friend_blocks b
       where (b.blocker = (select auth.uid()) and b.blocked = p.id)
          or (b.blocker = p.id and b.blocked = (select auth.uid()))
     )
   );
