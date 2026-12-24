# PC·휴대폰 동기화 설정 (Supabase)

할 일·노트를 여러 기기에서 함께 쓰려면 한 번만 아래 설정을 하면 된다.
Supabase 무료 플랜으로 충분하다. 메뉴 이름은 Supabase 화면이 바뀌면 조금 다를 수 있다.

## 1. 프로젝트 만들기

1. <https://supabase.com> 에 가입하고 **New project**를 누른다.
2. 이름(예: `todo`), 데이터베이스 비밀번호(아무 긴 값, 앱에는 쓰지 않음), 지역(**Northeast Asia (Seoul)**)을 고르고 만든다.

## 2. 데이터 표 만들기

왼쪽 메뉴 **SQL Editor** → 새 쿼리에 아래를 그대로 붙여 넣고 **Run**.

```sql
-- 항목 하나(할 일 1개, 노트 1건 …)가 한 줄이다.
create sequence if not exists public.items_rev_seq;

create table if not exists public.items (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text not null,
  id         text not null,
  data       jsonb,
  deleted    boolean not null default false,
  rev        bigint not null default nextval('public.items_rev_seq'),
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

create index if not exists items_user_rev on public.items (user_id, rev);

-- 바뀔 때마다 rev를 새로 매긴다(다른 기기가 '어디까지 받았는지' 기준).
create or replace function public.items_touch() returns trigger
language plpgsql as $$
begin
  new.rev := nextval('public.items_rev_seq');
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.items_touch();

-- 로그인한 본인의 줄만 읽고 쓸 수 있다.
alter table public.items enable row level security;

drop policy if exists "items select own" on public.items;
drop policy if exists "items insert own" on public.items;
drop policy if exists "items update own" on public.items;
create policy "items select own" on public.items for select to authenticated using (auth.uid() = user_id);
create policy "items insert own" on public.items for insert to authenticated with check (auth.uid() = user_id);
create policy "items update own" on public.items for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update on public.items to authenticated;
grant usage on sequence public.items_rev_seq to authenticated;
```

`Success. No rows returned`가 나오면 된다.

## 3. 내 계정 만들기 (다른 사람은 가입 못 하게)

1. **Authentication → Sign In / Providers**(또는 Settings)에서 **Allow new users to sign up**을 끈다.
2. **Authentication → Users → Add user → Create new user**에서 이메일·비밀번호를 넣고
   **Auto Confirm User**를 켠 채 만든다. 이 이메일·비밀번호로 앱에 로그인한다.

## 4. 앱에 연결하기

**Project Settings → API**(또는 **Data API / API Keys**)에서 두 값을 찾는다.

- **Project URL** — `https://xxxxxxxx.supabase.co`
- **anon / publishable 키** — 공개용 키. 웹페이지에 들어가도 되는 키다.

`js/sync-config.js`의 `url`, `anonKey`에 넣는다.
**service_role / secret 키는 절대 넣지 않는다**(모든 규칙을 무시하는 관리자 키).

## 5. 휴대폰에서 열기

앱을 인터넷 주소(https)로 올려야 휴대폰에서 열 수 있다. 정적 파일만 있으므로 무료로 올릴 수 있다.

- **GitHub Pages** — 저장소가 공개(public)여야 무료. 코드만 공개되고, 데이터는 Supabase에 있어 공개되지 않는다.
- **Cloudflare Pages / Netlify** — 비공개 저장소도 무료로 연결 가능.

휴대폰 브라우저에서 주소를 열고 **홈 화면에 추가**하면 앱처럼 쓸 수 있다.

## 6. 구글 캘린더 구독 (선택)

마감일이 있는 할 일을 구글 캘린더에서 보려면 한 번만 실행한다. **SQL Editor** → 새 쿼리에 붙여 넣고 **Run**.

```sql
-- 캘린더 파일(.ics)을 두는 공개 저장 공간. 파일 이름이 추측할 수 없는 무작위 값이라 주소를 아는 사람만 볼 수 있다.
insert into storage.buckets (id, name, public)
values ('calendar', 'calendar', true)
on conflict (id) do update set public = true;

-- 로그인한 본인 폴더(<내 사용자 id>/)에만 파일을 만들고 고치고 지울 수 있다.
drop policy if exists "calendar read own" on storage.objects;
drop policy if exists "calendar insert own" on storage.objects;
drop policy if exists "calendar update own" on storage.objects;
drop policy if exists "calendar delete own" on storage.objects;
create policy "calendar read own" on storage.objects for select to authenticated
  using (bucket_id = 'calendar' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "calendar insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'calendar' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "calendar update own" on storage.objects for update to authenticated
  using (bucket_id = 'calendar' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'calendar' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "calendar delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'calendar' and (storage.foldername(name))[1] = auth.uid()::text);
```

그다음 앱의 동기화 창(오른쪽 위 버튼) → **구글 캘린더 구독** → [구독 주소 만들기] → [주소 복사].
PC 구글 캘린더 → 왼쪽 **다른 캘린더** 옆 **+** → **URL로 추가** → 주소 붙여넣기 → **캘린더 추가**.

- 할 일을 고치면 앱이 캘린더 파일을 다시 올린다(동기화할 때, 바뀐 경우에만). 메모는 넣지 않는다.
- 구글은 구독 캘린더를 몇 시간~하루 간격으로 새로 읽으므로 반영이 늦을 수 있다.
- 주소가 새어 나갔다면 [주소 바꾸기]. 예전 주소는 바로 동작하지 않게 된다.

## 7. 서버 휴지통 (권장)

동기화로 지운 항목의 마지막 내용을 서버에 따로 남겨 둔다. 실수로 지워져도(다른 기기까지 지워져도) 여기서 되살릴 수 있다.
한 번만 실행한다. **SQL Editor** → 새 쿼리에 붙여 넣고 **Run**.

```sql
-- 지운 항목의 마지막 내용을 남기는 표. 본인 것만 읽을 수 있고, 앱은 여기에 직접 쓰지 않는다.
create table if not exists public.items_trash (
  user_id    uuid not null,
  kind       text not null,
  id         text not null,
  data       jsonb not null,
  deleted_at timestamptz not null default now()
);
create index if not exists items_trash_user_time on public.items_trash (user_id, deleted_at desc);
alter table public.items_trash enable row level security;
drop policy if exists "trash select own" on public.items_trash;
create policy "trash select own" on public.items_trash for select to authenticated using (auth.uid() = user_id);
revoke all on public.items_trash from anon, authenticated;
grant select on public.items_trash to authenticated;

-- 항목이 '지움'으로 바뀌기 직전의 내용을 휴지통에 옮겨 둔다.
create or replace function public.items_keep_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted and not old.deleted and old.data is not null then
    insert into public.items_trash (user_id, kind, id, data) values (old.user_id, old.kind, old.id, old.data);
  end if;
  return new;
end $$;
revoke all on function public.items_keep_deleted() from public, anon, authenticated;

drop trigger if exists items_keep_deleted on public.items;
create trigger items_keep_deleted before update on public.items
  for each row execute function public.items_keep_deleted();
```

`Success. No rows returned`가 나오면 된다. 이 설정 **이후에** 지운 항목부터 남는다(이전에 지운 것은 되살릴 수 없다).

**휴지통 보기** — 최근에 지운 것부터:

```sql
select kind, data->>'title' as 제목, deleted_at at time zone 'Asia/Seoul' as 지운_시각
from public.items_trash
order by deleted_at desc
limit 50;
```

**되살리기** — 아래 `interval '1 day'`를 되살릴 기간으로 바꿔 실행한다(지난 하루 동안 지운 것).
서버의 항목이 되살아나면 각 기기는 다음 동기화 때 받아 간다.

```sql
update public.items i
set data = t.data, deleted = false
from (
  select distinct on (user_id, kind, id) user_id, kind, id, data
  from public.items_trash
  where deleted_at > now() - interval '1 day'
  order by user_id, kind, id, deleted_at desc
) t
where i.user_id = t.user_id and i.kind = t.kind and i.id = t.id and i.deleted;
```

**오래된 휴지통 비우기**(선택, 가끔): `delete from public.items_trash where deleted_at < now() - interval '30 days';`

## 8. 앱을 닫아 둬도 오는 마감 알림 (선택)

1. [push-setup.sql](push-setup.sql)의 `push_call()` 안 주소를 내 Project URL로 바꾸고 **SQL Editor**에서 실행한다.
2. `supabase/functions/push-due`를 Edge Function으로 배포한다. 이름은 `push-due`, **Verify JWT는 끈다**(DB만 아는 비밀 값으로 따로 확인한다).
3. SQL Editor에서 `select private.push_call();`을 한 번 실행해 서버 키를 만든다.

그다음 기기마다 앱에 로그인하고 브리핑의 [마감 알림]을 켠다. 비밀 값과 서버 키는 서버의 Vault 안에만 있다.
매분 할 일의 마감을 읽어 보고, 알릴 것이 있을 때만 보낸다. 알림 글은 암호화돼 브라우저 회사의 푸시 서버(크롬은 구글)를 거친다.

## 동작 방식

- 로그인하면 이 기기의 데이터와 서버 데이터를 항목별로 합친다(처음 로그인할 때 서로 없는 것은 모두 남는다).
- 고친 내용은 몇 초 안에 올라가고, 다른 기기는 앱을 열 때·다시 볼 때·30초마다 받아 온다.
- 인터넷이 끊겨도 그대로 쓸 수 있고, 연결되면 맞춘다.
- 같은 항목을 두 기기에서 맞추기 전에 각각 고쳤다면, 나중에 맞춘 기기 쪽이 남는다.
- **한꺼번에 지우기 확인** — 한 번에 5건 이상 지우거나 남은 항목을 모두 지우면, 서버에 올리기 전에 묻는다. [취소]하면 지우지 않고 서버의 내용으로 되돌린다. 앱이 화면에 보이지 않을 때는 묻지 않고 미뤘다가 다시 열 때 묻는다.
- **저장 데이터가 지워졌을 때** — 앱이 열린 채로 브라우저의 사이트 데이터가 지워지면, 동기화를 멈추고 로그아웃 상태로 돌린다(서버에는 아무것도 보내지 않는다). 다시 로그인하면 서버의 내용을 받아 온다. 브라우저 캐시를 지울 때는 '캐시된 이미지 및 파일'만 고르고 '쿠키 및 사이트 데이터'는 빼는 것이 안전하다.
  할 일과 노트는 한 건이 한 항목이다.
- 로그아웃해도 이 기기의 데이터는 지워지지 않는다.
