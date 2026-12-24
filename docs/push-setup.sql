-- 앱을 닫아 둬도 오는 마감 알림(웹 푸시) — 서버 준비.
-- 순서: ① 이 SQL 실행 ② Edge Function push-due 배포(verify_jwt 끔) ③ 맨 아래 '처음 한 번' 실행.
-- 매분 push_tick()이 알릴 할 일을 찾아 보낼 목록에 넣고, 있을 때만 Edge Function을 부른다.
-- 기존 items 표는 읽기만 하고 바꾸지 않는다. 비밀 값은 모두 서버 안(Vault)에서 만들어지고 밖으로 나오지 않는다.

create extension if not exists pg_net;
create extension if not exists pg_cron;
create schema if not exists private;

-- 알림 받을 기기. 본인 것만 읽고 쓴다.
create table if not exists public.push_subscriptions (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null check (endpoint ~ '^https://' and length(endpoint) < 2000),
  p256dh      text not null check (length(p256dh) between 80 and 100),
  auth        text not null check (length(auth) between 16 and 40),
  remind_time text not null default '09:00' check (remind_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  updated_at  timestamptz not null default now(),
  primary key (user_id, endpoint)
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "push own" on public.push_subscriptions;
create policy "push own" on public.push_subscriptions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- 보낸/보낼 알림. (기기, key)가 하나라 같은 알림은 한 번만 간다. 앱에서는 보이지 않는다.
create table if not exists private.push_outbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  endpoint   text not null,
  key        text not null,
  payload    jsonb not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz,
  tries      int not null default 0,
  unique (user_id, endpoint, key),
  foreign key (user_id, endpoint) references public.push_subscriptions (user_id, endpoint) on delete cascade
);

-- DB가 Edge Function을 부를 때 쓰는 비밀 값
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'push_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_secret');
  end if;
end $$;

create or replace function private.push_call() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://phortlwnwrojrpapqvdk.supabase.co/functions/v1/push-due',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000);
end $$;

-- 매분: 알릴 것을 찾는다. 시각은 한국 시간의 'YYYY-MM-DD HH:MM' 글자로 비교한다(이상한 날짜가 있어도 멈추지 않게).
create or replace function private.push_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := now() at time zone 'Asia/Seoul';
  v_today text := to_char(v_local, 'YYYY-MM-DD');
  v_now   text := to_char(v_local, 'YYYY-MM-DD HH24:MI');
  v_from  text := to_char(v_local - interval '10 minutes', 'YYYY-MM-DD HH24:MI');
  v_to    text := to_char(v_local + interval '10 minutes', 'YYYY-MM-DD HH24:MI');
begin
  -- 시간을 정한 할 일: 10분 전(늦게 알게 되면 10분 뒤까지)
  insert into private.push_outbox (user_id, endpoint, key, payload)
  select s.user_id, s.endpoint, i.id || '/' || (i.data->>'dueTime') || '@' || (i.data->>'dueDate'),
    jsonb_build_object(
      'title', left((i.data->>'dueTime') || ' ' || (i.data->>'title'), 120),
      'body', case when (i.data->>'dueDate') || ' ' || (i.data->>'dueTime') > v_now then '곧 마감이에요.' else '마감 시간이에요.' end,
      'tag', 'todo-' || i.id)
  from public.items i
  join public.push_subscriptions s on s.user_id = i.user_id
  where i.kind = 'todo' and not i.deleted
    and coalesce(i.data->>'completed', 'false') <> 'true'
    and i.data->>'dueTime' is not null
    and (i.data->>'dueDate') || ' ' || (i.data->>'dueTime') between v_from and v_to
  on conflict do nothing;

  -- 하루 한 번: 기한 지남 · 오늘 마감
  insert into private.push_outbox (user_id, endpoint, key, payload)
  select s.user_id, s.endpoint, 'daily@' || v_today,
    jsonb_build_object('title', '오늘 할 일 알림', 'tag', 'todo-brief', 'body', concat_ws(E'\n',
      case when t.late > 0 then '기한 지남 ' || t.late || '건: ' || t.late_names || case when t.late > 2 then ' 외' else '' end end,
      case when t.due > 0 then '오늘 마감 ' || t.due || '건: ' || t.due_names || case when t.due > 2 then ' 외' else '' end end))
  from public.push_subscriptions s
  cross join lateral (
    select count(*) filter (where x.late) as late,
      count(*) filter (where not x.late) as due,
      string_agg(x.name, ', ' order by x.n) filter (where x.late and x.n <= 2) as late_names,
      string_agg(x.name, ', ' order by x.n) filter (where not x.late and x.n <= 2) as due_names
    from (
      select i.data->>'dueDate' < v_today as late,
        left(concat_ws(' ', case when i.data->>'dueDate' = v_today then i.data->>'dueTime' end, i.data->>'title'), 60) as name,
        row_number() over (partition by i.data->>'dueDate' < v_today
          order by i.data->>'dueDate', i.data->>'dueTime' nulls last, i.id) as n
      from public.items i
      where i.user_id = s.user_id and i.kind = 'todo' and not i.deleted
        and coalesce(i.data->>'completed', 'false') <> 'true'
        and i.data->>'dueDate' <= v_today
    ) x
  ) t
  where v_today || ' ' || s.remind_time between v_from and v_now and t.late + t.due > 0
  on conflict do nothing;

  delete from private.push_outbox where created_at < now() - interval '3 days';

  if exists (select 1 from private.push_outbox
             where sent_at is null and tries < 5 and created_at > now() - interval '15 minutes') then
    perform private.push_call();
  end if;
end $$;

-- 아래 네 개는 Edge Function(service_role)만 부른다.
create or replace function public.push_check_secret(p_secret text) returns boolean
language sql security definer set search_path = '' as $$
  select coalesce((select decrypted_secret = p_secret from vault.decrypted_secrets where name = 'push_secret'), false)
$$;

create or replace function public.push_get_vapid() returns jsonb
language sql security definer set search_path = '' as $$
  select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'push_vapid'
$$;

create or replace function public.push_init_vapid(p_vapid jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(720411);
  if not exists (select 1 from vault.secrets where name = 'push_vapid') then
    perform vault.create_secret(p_vapid::text, 'push_vapid');
  end if;
  return public.push_get_vapid();
end $$;

create or replace function public.push_claim()
returns table (id bigint, endpoint text, p256dh text, auth text, payload jsonb)
language sql security definer set search_path = '' as $$
  with picked as (
    select o.id from private.push_outbox o
    where o.sent_at is null and o.tries < 5 and o.created_at > now() - interval '15 minutes'
      and (o.claimed_at is null or o.claimed_at < now() - interval '50 seconds')
    order by o.id limit 100 for update skip locked
  ), marked as (
    update private.push_outbox o set claimed_at = now(), tries = o.tries + 1
    from picked where o.id = picked.id returning o.*
  )
  select m.id, s.endpoint, s.p256dh, s.auth, m.payload
  from marked m join public.push_subscriptions s on s.user_id = m.user_id and s.endpoint = m.endpoint
$$;

create or replace function public.push_done(p_results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.push_outbox o set sent_at = now()
  from jsonb_to_recordset(p_results) as r(id bigint, result text)
  where o.id = r.id and r.result = 'sent';
  -- 앱을 지웠거나 알림을 막은 기기는 뺀다
  delete from public.push_subscriptions s
  using private.push_outbox o, jsonb_to_recordset(p_results) as r(id bigint, result text)
  where o.id = r.id and r.result = 'gone' and s.user_id = o.user_id and s.endpoint = o.endpoint;
end $$;

-- 아래 두 개는 로그인한 앱이 부른다.
create or replace function public.push_public_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret::jsonb->>'publicKey' from vault.decrypted_secrets where name = 'push_vapid'
$$;

-- 이 기기로 시험 알림(1분에 한 번)
create or replace function public.push_test(p_endpoint text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  insert into private.push_outbox (user_id, endpoint, key, payload)
  select s.user_id, s.endpoint, 'test@' || to_char(now(), 'YYYY-MM-DD HH24:MI'),
    jsonb_build_object('title', '알림 시험', 'body', '앱을 닫아 둬도 이렇게 알려 드려요.', 'tag', 'todo-test')
  from public.push_subscriptions s
  where s.user_id = (select auth.uid()) and s.endpoint = p_endpoint
  on conflict do nothing;
  get diagnostics v_count = row_count;
  if v_count > 0 then perform private.push_call(); end if;
  return v_count > 0;
end $$;

revoke all on schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.push_check_secret(text), public.push_get_vapid(), public.push_init_vapid(jsonb),
  public.push_claim(), public.push_done(jsonb), public.push_public_key(), public.push_test(text) from public, anon, authenticated;
grant execute on function public.push_check_secret(text), public.push_get_vapid(), public.push_init_vapid(jsonb),
  public.push_claim(), public.push_done(jsonb) to service_role;
grant execute on function public.push_public_key(), public.push_test(text) to authenticated;

-- 매분 확인 · 실행 기록은 7일만
select cron.schedule('push-tick', '* * * * *', 'select private.push_tick()');
select cron.schedule('push-log-cleanup', '20 18 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

-- 처음 한 번(Edge Function 배포 뒤): 서버 키를 만든다
--   select private.push_call();
-- 모두 끄려면
--   select cron.unschedule('push-tick'); select cron.unschedule('push-log-cleanup');
