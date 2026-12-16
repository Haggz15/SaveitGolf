-- Run this once in the Supabase SQL editor for your project.
-- Creates the profiles table used by the Sign Up / Profile Setup flow and
-- locks it down with row-level security so users can only write their own row.

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  username text unique,
  full_name text,
  home_state text,
  handicap_index numeric,
  created_at timestamptz not null default now()
);

-- Existing installations created the column as `handicap`; rename it in place
-- so the app's handicap_index field matches without losing any data.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'handicap'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'handicap_index'
  ) then
    alter table public.profiles rename column handicap to handicap_index;
  end if;
end $$;

alter table public.profiles enable row level security;

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
create policy "Profiles are viewable by everyone"
  on public.profiles for select
  using (true);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = user_id);

-- Followers: one row per "A follows B" relationship.
create table if not exists public.followers (
  id uuid primary key default gen_random_uuid(),
  follower_id uuid not null references auth.users (id) on delete cascade,
  following_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint followers_no_self_follow check (follower_id <> following_id),
  constraint followers_unique unique (follower_id, following_id)
);

create index if not exists followers_follower_id_idx on public.followers (follower_id);
create index if not exists followers_following_id_idx on public.followers (following_id);

alter table public.followers enable row level security;

drop policy if exists "Follow relationships are viewable by everyone" on public.followers;
create policy "Follow relationships are viewable by everyone"
  on public.followers for select
  using (true);

drop policy if exists "Users can follow as themselves" on public.followers;
create policy "Users can follow as themselves"
  on public.followers for insert
  with check (auth.uid() = follower_id);

drop policy if exists "Users can unfollow their own follows" on public.followers;
create policy "Users can unfollow their own follows"
  on public.followers for delete
  using (auth.uid() = follower_id);

-- follower_id/following_id carry two FKs each on purpose, same as
-- posts.user_id above: auth.users for cascade-delete, and explicitly-named
-- ones to public.profiles(user_id) so PostgREST can embed
-- `profiles!followers_follower_id_profiles_fkey(...)` /
-- `profiles!followers_following_id_profiles_fkey(...)` to get the
-- follower's/followed user's username, full name, and avatar in one query
-- (see getFollowersList/getFollowingList in services/social.js).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'followers_follower_id_profiles_fkey'
  ) then
    alter table public.followers
      add constraint followers_follower_id_profiles_fkey
      foreign key (follower_id) references public.profiles (user_id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'followers_following_id_profiles_fkey'
  ) then
    alter table public.followers
      add constraint followers_following_id_profiles_fkey
      foreign key (following_id) references public.profiles (user_id) on delete cascade;
  end if;
end $$;

-- Friend requests: reserved for a future request/accept flow (the Add
-- Friends and profile Follow buttons currently follow directly, without
-- requiring acceptance).
create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint friend_requests_no_self_request check (requester_id <> recipient_id),
  constraint friend_requests_unique unique (requester_id, recipient_id)
);

alter table public.friend_requests enable row level security;

drop policy if exists "Users can view requests they sent or received" on public.friend_requests;
create policy "Users can view requests they sent or received"
  on public.friend_requests for select
  using (auth.uid() = requester_id or auth.uid() = recipient_id);

drop policy if exists "Users can send requests as themselves" on public.friend_requests;
create policy "Users can send requests as themselves"
  on public.friend_requests for insert
  with check (auth.uid() = requester_id);

drop policy if exists "Recipients can respond to their requests" on public.friend_requests;
create policy "Recipients can respond to their requests"
  on public.friend_requests for update
  using (auth.uid() = recipient_id);

drop policy if exists "Requesters can cancel their own requests" on public.friend_requests;
create policy "Requesters can cancel their own requests"
  on public.friend_requests for delete
  using (auth.uid() = requester_id);

-- Posts: a hole photo/video shared to the feed.
-- user_id carries two FKs on purpose: auth.users for cascade-delete, and an
-- explicitly-named one to public.profiles(user_id) so PostgREST can embed
-- `profiles!posts_user_id_profiles_fkey(...)` to get the author's username.
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id text,
  course_name text not null,
  city text,
  state text,
  lat double precision,
  lng double precision,
  hole integer,
  par integer,
  caption text,
  media_url text not null,
  media_type text not null check (media_type in ('photo', 'video')),
  likes_count integer not null default 0,
  comments_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists posts_user_id_idx on public.posts (user_id);
create index if not exists posts_created_at_idx on public.posts (created_at desc);
create index if not exists posts_course_id_idx on public.posts (course_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'posts_user_id_profiles_fkey'
  ) then
    alter table public.posts
      add constraint posts_user_id_profiles_fkey
      foreign key (user_id) references public.profiles (user_id) on delete cascade;
  end if;
end $$;

alter table public.posts enable row level security;

drop policy if exists "Posts are viewable by everyone" on public.posts;
create policy "Posts are viewable by everyone"
  on public.posts for select
  using (true);

drop policy if exists "Users can create their own posts" on public.posts;
create policy "Users can create their own posts"
  on public.posts for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own posts" on public.posts;
create policy "Users can update their own posts"
  on public.posts for update
  using (auth.uid() = user_id);

drop policy if exists "Users can delete their own posts" on public.posts;
create policy "Users can delete their own posts"
  on public.posts for delete
  using (auth.uid() = user_id);

-- Scorecards: a completed round, replacing the old on-device-only AsyncStorage store.
create table if not exists public.scorecards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id text,
  course_name text not null,
  city text,
  state text,
  lat double precision,
  lng double precision,
  holes_count integer not null,
  holes jsonb not null,
  total_score integer not null,
  total_par integer not null,
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists scorecards_user_id_idx on public.scorecards (user_id);
create index if not exists scorecards_course_id_idx on public.scorecards (course_id);

-- Optional photo attached on the Scorecard screen, used as the full
-- background of the scorecard card and its camera-roll share image.
alter table public.scorecards add column if not exists photo_url text;

-- Optional user-typed nine name(s) (e.g. "Blue", "Ridge / Trail") for
-- courses with multiple/composite nines, set on the hole-count step of
-- scorecard creation. composite_back only applies to 18-hole rounds.
alter table public.scorecards add column if not exists composite_front text;
alter table public.scorecards add column if not exists composite_back text;

-- Per-hole par pulled from the Golf Course API at scorecard-creation time
-- (JSON-stringified array, front-to-back hole order), stored purely so the
-- over/under total can be recomputed later — never rendered per-hole on the
-- scorecard itself. total_par defaults to 72 as a last-resort fallback for
-- any row saved without live par data (9-hole rounds fall back to 36 in
-- application code).
alter table public.scorecards add column if not exists pars text;
alter table public.scorecards add column if not exists total_par integer default 72;

-- Which nine a 9-hole round was played on, so the card can label its holes
-- 1-9 (front) or 10-18 (back) and show the right "Front"/"Back" total.
-- Always 'front' for 18-hole rounds, where both nines are shown anyway.
alter table public.scorecards add column if not exists nine_side text default 'front';

-- At most one scorecard per user is pinned at a time (enforced in
-- application code, not a DB constraint); pinned rounds sort first in the
-- Past Scorecards list.
alter table public.scorecards add column if not exists pinned boolean default false;

-- Which of the two photo layouts ("side" or "behind") an attached photo
-- uses on the card, set via the layout toggle shown above the card once a
-- photo is added. Always "behind" for rows without a photo.
alter table public.scorecards add column if not exists photo_layout text default 'behind';

alter table public.scorecards enable row level security;

drop policy if exists "Scorecards are viewable by everyone" on public.scorecards;
create policy "Scorecards are viewable by everyone"
  on public.scorecards for select
  using (true);

drop policy if exists "Users can create their own scorecards" on public.scorecards;
create policy "Users can create their own scorecards"
  on public.scorecards for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own scorecards" on public.scorecards;
create policy "Users can update their own scorecards"
  on public.scorecards for update
  using (auth.uid() = user_id);

drop policy if exists "Users can delete their own scorecards" on public.scorecards;
create policy "Users can delete their own scorecards"
  on public.scorecards for delete
  using (auth.uid() = user_id);

-- Storage bucket for scorecard photos, public read, writes restricted to
-- the uploading user's own folder (objects are stored at `${user_id}/...`).
-- Uploads use upsert (fixed `${user_id}/${scorecardId}.jpg` path) so
-- re-picking a photo overwrites the same object, which needs an UPDATE
-- policy in addition to INSERT.
insert into storage.buckets (id, name, public)
values ('scorecards', 'scorecards', true)
on conflict (id) do nothing;

drop policy if exists "Scorecard photos are publicly readable" on storage.objects;
create policy "Scorecard photos are publicly readable"
  on storage.objects for select
  using (bucket_id = 'scorecards');

drop policy if exists "Users can upload scorecard photos to their own folder" on storage.objects;
create policy "Users can upload scorecard photos to their own folder"
  on storage.objects for insert
  with check (bucket_id = 'scorecards' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can replace their own scorecard photos" on storage.objects;
create policy "Users can replace their own scorecard photos"
  on storage.objects for update
  using (bucket_id = 'scorecards' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can delete their own scorecard photos" on storage.objects;
create policy "Users can delete their own scorecard photos"
  on storage.objects for delete
  using (bucket_id = 'scorecards' and (storage.foldername(name))[1] = auth.uid()::text);

-- Storage bucket for post photos/videos, public read (feed media needs to
-- load without auth), writes restricted to the uploading user's own folder
-- (objects are stored at `${user_id}/...`).
insert into storage.buckets (id, name, public)
values ('posts', 'posts', true)
on conflict (id) do nothing;

drop policy if exists "Post media is publicly readable" on storage.objects;
create policy "Post media is publicly readable"
  on storage.objects for select
  using (bucket_id = 'posts');

drop policy if exists "Users can upload post media to their own folder" on storage.objects;
create policy "Users can upload post media to their own folder"
  on storage.objects for insert
  with check (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can delete their own post media" on storage.objects;
create policy "Users can delete their own post media"
  on storage.objects for delete
  using (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);

-- Profile photo: shown on the Profile screen, the feed, comments, and
-- optionally scorecards.
alter table public.profiles add column if not exists avatar_url text;

-- Storage bucket for profile photos, public read, writes restricted to the
-- uploading user's own folder (objects are stored at `${user_id}/...`).
-- Uploads use upsert so re-picking a photo overwrites the same object,
-- which needs an UPDATE policy in addition to INSERT.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "Avatar photos are publicly readable" on storage.objects;
create policy "Avatar photos are publicly readable"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "Users can upload avatars to their own folder" on storage.objects;
create policy "Users can upload avatars to their own folder"
  on storage.objects for insert
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can replace their own avatar" on storage.objects;
create policy "Users can replace their own avatar"
  on storage.objects for update
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can delete their own avatar" on storage.objects;
create policy "Users can delete their own avatar"
  on storage.objects for delete
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- Comments: one row per comment on a post. user_id carries the same
-- dual-FK pattern as posts.user_id so PostgREST can embed the commenter's
-- profile (username, avatar_url) alongside each row.
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  comment_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists comments_post_id_idx on public.comments (post_id);
create index if not exists comments_user_id_idx on public.comments (user_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'comments_user_id_profiles_fkey'
  ) then
    alter table public.comments
      add constraint comments_user_id_profiles_fkey
      foreign key (user_id) references public.profiles (user_id) on delete cascade;
  end if;
end $$;

alter table public.comments enable row level security;

drop policy if exists "Comments are viewable by everyone" on public.comments;
create policy "Comments are viewable by everyone"
  on public.comments for select
  using (true);

drop policy if exists "Users can add comments as themselves" on public.comments;
create policy "Users can add comments as themselves"
  on public.comments for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own comments" on public.comments;
create policy "Users can delete their own comments"
  on public.comments for delete
  using (auth.uid() = user_id);

-- Keeps posts.comments_count in sync so the Feed tab's "most liked and
-- commented" sort has real numbers to sort on.
create or replace function public.handle_comments_count_change()
returns trigger as $$
begin
  if (tg_op = 'INSERT') then
    update public.posts set comments_count = comments_count + 1 where id = new.post_id;
    return new;
  elsif (tg_op = 'DELETE') then
    update public.posts set comments_count = greatest(comments_count - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end;
$$ language plpgsql security definer;

drop trigger if exists comments_count_after_insert on public.comments;
create trigger comments_count_after_insert
  after insert on public.comments
  for each row execute function public.handle_comments_count_change();

drop trigger if exists comments_count_after_delete on public.comments;
create trigger comments_count_after_delete
  after delete on public.comments
  for each row execute function public.handle_comments_count_change();

-- Post likes: one row per (post, user) so a like can be toggled per-user
-- and posts.likes_count stays accurate for the Feed tab's sort and for
-- deciding when to fire a "liked your post" notification.
create table if not exists public.post_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint post_likes_unique unique (post_id, user_id)
);

create index if not exists post_likes_post_id_idx on public.post_likes (post_id);
create index if not exists post_likes_user_id_idx on public.post_likes (user_id);

alter table public.post_likes enable row level security;

drop policy if exists "Post likes are viewable by everyone" on public.post_likes;
create policy "Post likes are viewable by everyone"
  on public.post_likes for select
  using (true);

drop policy if exists "Users can like posts as themselves" on public.post_likes;
create policy "Users can like posts as themselves"
  on public.post_likes for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can unlike posts as themselves" on public.post_likes;
create policy "Users can unlike posts as themselves"
  on public.post_likes for delete
  using (auth.uid() = user_id);

create or replace function public.handle_post_likes_count_change()
returns trigger as $$
begin
  if (tg_op = 'INSERT') then
    update public.posts set likes_count = likes_count + 1 where id = new.post_id;
    return new;
  elsif (tg_op = 'DELETE') then
    update public.posts set likes_count = greatest(likes_count - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end;
$$ language plpgsql security definer;

drop trigger if exists post_likes_count_after_insert on public.post_likes;
create trigger post_likes_count_after_insert
  after insert on public.post_likes
  for each row execute function public.handle_post_likes_count_change();

drop trigger if exists post_likes_count_after_delete on public.post_likes;
create trigger post_likes_count_after_delete
  after delete on public.post_likes
  for each row execute function public.handle_post_likes_count_change();

-- Notifications: fired when a post gets liked, commented on, shared, or a
-- user is mentioned in a comment. actor_id carries the same dual-FK
-- pattern so PostgREST can embed the acting user's profile (username,
-- avatar_url). RLS only lets a user read their own notifications, but lets
-- any signed-in user insert a notification *about themselves* (as the
-- actor) for someone else — that's what lets "user A likes user B's post"
-- create a row addressed to B while running under A's session.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'share', 'mention')),
  post_id uuid references public.posts (id) on delete cascade,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_id_idx on public.notifications (user_id, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'notifications_actor_id_profiles_fkey'
  ) then
    alter table public.notifications
      add constraint notifications_actor_id_profiles_fkey
      foreign key (actor_id) references public.profiles (user_id) on delete cascade;
  end if;
end $$;

alter table public.notifications enable row level security;

drop policy if exists "Users can view their own notifications" on public.notifications;
create policy "Users can view their own notifications"
  on public.notifications for select
  using (auth.uid() = user_id);

drop policy if exists "Users can create notifications as the acting user" on public.notifications;
create policy "Users can create notifications as the acting user"
  on public.notifications for insert
  with check (auth.uid() = actor_id);

drop policy if exists "Users can mark their own notifications read" on public.notifications;
create policy "Users can mark their own notifications read"
  on public.notifications for update
  using (auth.uid() = user_id);

-- Course rankings: a user's personal 0.0-10.0 rating for a course, shown
-- in the Profile screen's Course Rankings tab.
create table if not exists public.course_rankings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id text,
  course_name text not null,
  rating numeric(3, 1) not null check (rating >= 0 and rating <= 10),
  created_at timestamptz not null default now()
);

-- Rating is nullable so a course played (see my_courses) can be auto-added
-- here unranked, then surfaced at the bottom of the Course Rankings tab
-- with a prompt to rate it, rather than forcing a guessed rating up front.
alter table public.course_rankings alter column rating drop not null;

create index if not exists course_rankings_user_id_idx on public.course_rankings (user_id);

alter table public.course_rankings enable row level security;

drop policy if exists "Course rankings are viewable by everyone" on public.course_rankings;
create policy "Course rankings are viewable by everyone"
  on public.course_rankings for select
  using (true);

drop policy if exists "Users can create their own course rankings" on public.course_rankings;
create policy "Users can create their own course rankings"
  on public.course_rankings for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own course rankings" on public.course_rankings;
create policy "Users can update their own course rankings"
  on public.course_rankings for update
  using (auth.uid() = user_id);

drop policy if exists "Users can delete their own course rankings" on public.course_rankings;
create policy "Users can delete their own course rankings"
  on public.course_rankings for delete
  using (auth.uid() = user_id);

-- Extends notifications with the two in-app activity types (new_post,
-- new_scorecard) fired when someone you follow posts or logs a round, plus
-- the columns those types need: scorecard_id (post_id is post-only) and a
-- denormalized course_name (matches how posts.course_name is itself
-- denormalized) so the panel can render "posted at {course}" without a
-- conditional join across posts vs scorecards.
-- 'tag' (caption tagging) and 'follow' (new follower) added alongside the
-- rest — kept in the same constraint rather than a separate migration.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like', 'comment', 'share', 'mention', 'new_post', 'new_scorecard', 'tag', 'follow', 'save', 'repost'));

alter table public.notifications add column if not exists scorecard_id uuid references public.scorecards (id) on delete cascade;
alter table public.notifications add column if not exists course_name text;

-- Saved posts: bookmarking a feed post saves it here so it can be shown
-- on the user's own profile later (viewing that list is a follow-up, not
-- built in this pass).
create table if not exists public.saved_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint saved_posts_unique unique (user_id, post_id)
);

create index if not exists saved_posts_user_id_idx on public.saved_posts (user_id);

alter table public.saved_posts enable row level security;

drop policy if exists "Users can view their own saved posts" on public.saved_posts;
create policy "Users can view their own saved posts"
  on public.saved_posts for select
  using (auth.uid() = user_id);

drop policy if exists "Users can save posts as themselves" on public.saved_posts;
create policy "Users can save posts as themselves"
  on public.saved_posts for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can unsave their own saved posts" on public.saved_posts;
create policy "Users can unsave their own saved posts"
  on public.saved_posts for delete
  using (auth.uid() = user_id);

-- posts.saves_count backs the count under the feed's Save button. RLS hides
-- other users' saved_posts rows, so the client can't count them itself —
-- same denormalized-counter pattern as likes_count/comments_count.
alter table public.posts add column if not exists saves_count integer not null default 0;

update public.posts p
set saves_count = (select count(*) from public.saved_posts s where s.post_id = p.id);

create or replace function public.handle_saved_posts_count_change()
returns trigger as $$
begin
  if (tg_op = 'INSERT') then
    update public.posts set saves_count = saves_count + 1 where id = new.post_id;
    return new;
  elsif (tg_op = 'DELETE') then
    update public.posts set saves_count = greatest(saves_count - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end;
$$ language plpgsql security definer;

drop trigger if exists saved_posts_count_after_insert on public.saved_posts;
create trigger saved_posts_count_after_insert
  after insert on public.saved_posts
  for each row execute function public.handle_saved_posts_count_change();

drop trigger if exists saved_posts_count_after_delete on public.saved_posts;
create trigger saved_posts_count_after_delete
  after delete on public.saved_posts
  for each row execute function public.handle_saved_posts_count_change();

-- Shot of the Week: posts.shares_count tracks the third engagement signal
-- (likes_count and comments_count already exist) via an RPC instead of a
-- trigger, since shares aren't rows in their own table — just a counter
-- bumped after a successful native share.
alter table public.posts add column if not exists shares_count integer not null default 0;

create or replace function public.increment_share_count(post_id uuid)
returns void as $$
begin
  update public.posts set shares_count = shares_count + 1 where id = post_id;
end;
$$ language plpgsql security definer;

grant execute on function public.increment_share_count(uuid) to authenticated;

create table if not exists public.shot_of_week (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  week_start date not null unique,
  created_at timestamptz not null default now()
);

alter table public.shot_of_week enable row level security;

drop policy if exists "Shot of the week is viewable by everyone" on public.shot_of_week;
create policy "Shot of the week is viewable by everyone"
  on public.shot_of_week for select
  using (true);

-- No insert/update/delete policy: this table is only ever written by
-- calculate_shot_of_week() below (security definer), invoked by the
-- pg_cron job — never directly by client requests.

-- calculate_shot_of_week() is defined at the bottom of this file, in the
-- Shot of the Week voting section (it also picks that week's nominees).

-- Schedules the weekly run via pg_cron. This requires the pg_cron
-- extension, which isn't enabled by default -- turn it on once via the
-- Supabase dashboard (Database -> Extensions -> pg_cron), then re-run this
-- file (or just this block) to register the schedule. Safe to run before
-- that: it detects the missing extension and skips with a notice instead
-- of failing.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Replaces the old Friday-22:00-UTC job, which ran after the Friday
    -- reveal had already started.
    if exists (select 1 from cron.job where jobname = 'shot-of-week-weekly') then
      perform cron.unschedule('shot-of-week-weekly');
    end if;
    if exists (select 1 from cron.job where jobname = 'shot-of-week') then
      perform cron.unschedule('shot-of-week');
    end if;
    perform cron.schedule(
      'shot-of-week',
      '0 4 * * 5',
      $cron$select public.calculate_shot_of_week();$cron$
    );
  else
    raise notice 'pg_cron extension not installed -- enable it (Database > Extensions) then re-run this file to schedule the weekly Shot of the Week job.';
  end if;
end $$;

-- My Courses: a user's personal course wishlist, shown in the Profile
-- screen's My Courses tab and used by the Map's "Courses I've Played"
-- filter to drop pins at each saved course's stored coordinates.
create table if not exists public.my_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id text,
  course_name text not null,
  city text,
  state text,
  latitude double precision,
  longitude double precision,
  created_at timestamptz not null default now()
);

create index if not exists my_courses_user_id_idx on public.my_courses (user_id);

-- User-controlled display order for the Courses Played tab (see
-- ProfileScreen's Edit/reorder mode) — defaults to 0 for every existing row,
-- so getMyCourses falls back to created_at desc among ties until a user
-- actually reorders their list.
alter table public.my_courses add column if not exists sort_order integer not null default 0;

-- Lets the app upsert on (user_id, course_id) so re-adding the same course
-- updates the existing row instead of creating a duplicate. Rows with a null
-- course_id never collide (nulls are never equal in a unique index), so
-- those always insert as new rows.
create unique index if not exists my_courses_user_course_idx
  on public.my_courses (user_id, course_id);

alter table public.my_courses enable row level security;

drop policy if exists "My courses are viewable by everyone" on public.my_courses;
create policy "My courses are viewable by everyone"
  on public.my_courses for select
  using (true);

drop policy if exists "Users can add their own courses" on public.my_courses;
create policy "Users can add their own courses"
  on public.my_courses for insert
  with check (auth.uid() = user_id);

-- Needed for the upsert-on-conflict path (re-adding an already-saved course).
drop policy if exists "Users can update their own courses" on public.my_courses;
create policy "Users can update their own courses"
  on public.my_courses for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can remove their own courses" on public.my_courses;
create policy "Users can remove their own courses"
  on public.my_courses for delete
  using (auth.uid() = user_id);

-- Content moderation: reports_count is kept in sync by the trigger below
-- (same denormalized-counter pattern as likes_count/comments_count), and
-- hidden flips true the moment a post crosses 5 reports so the app can just
-- filter `hidden = false` instead of counting reports itself on every read.
alter table public.posts add column if not exists reports_count integer not null default 0;
alter table public.posts add column if not exists hidden boolean not null default false;

-- Optional name for the specific nine played, for courses with more than 18
-- holes or informally-named combo nines (e.g. "Ridge", "Blue") — same concept
-- as scorecards.composite_front/composite_back, but a post only ever tags one
-- nine at a time since it's about a single hole.
alter table public.posts add column if not exists composite_name text;

-- Reports: one row per (post, reporter) so the same user can't inflate a
-- post's count by reporting it repeatedly. No update/delete policy for
-- regular users — status (pending/reviewed/dismissed/removed) is triaged by
-- the admin directly in the Supabase table editor using the service role,
-- which bypasses RLS entirely.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (
    reason in ('Inappropriate content', 'Spam', 'Harassment', 'Underage user', 'Other')
  ),
  status text not null default 'pending' check (
    status in ('pending', 'reviewed', 'dismissed', 'removed')
  ),
  created_at timestamptz not null default now(),
  constraint reports_unique unique (post_id, reporter_id)
);

create index if not exists reports_post_id_idx on public.reports (post_id);
create index if not exists reports_reporter_id_idx on public.reports (reporter_id);
create index if not exists reports_status_idx on public.reports (status);

alter table public.reports enable row level security;

drop policy if exists "Users can view their own reports" on public.reports;
create policy "Users can view their own reports"
  on public.reports for select
  using (auth.uid() = reporter_id);

drop policy if exists "Users can report posts as themselves" on public.reports;
create policy "Users can report posts as themselves"
  on public.reports for insert
  with check (auth.uid() = reporter_id);

-- Keeps posts.reports_count in sync and auto-hides a post the moment its
-- report count reaches 5 (mirrors handle_post_likes_count_change). Deleting
-- a report only decrements the counter — it never un-hides a post, since an
-- admin who wants a wrongly-hidden post back should do so deliberately
-- (updating posts.hidden directly) rather than have it flip back silently.
create or replace function public.handle_post_reports_count_change()
returns trigger as $$
begin
  if (tg_op = 'INSERT') then
    update public.posts
      set reports_count = reports_count + 1,
          hidden = hidden or (reports_count + 1) >= 5
      where id = new.post_id;
    return new;
  elsif (tg_op = 'DELETE') then
    update public.posts set reports_count = greatest(reports_count - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end;
$$ language plpgsql security definer;

drop trigger if exists reports_count_after_insert on public.reports;
create trigger reports_count_after_insert
  after insert on public.reports
  for each row execute function public.handle_post_reports_count_change();

drop trigger if exists reports_count_after_delete on public.reports;
create trigger reports_count_after_delete
  after delete on public.reports
  for each row execute function public.handle_post_reports_count_change();

-- Blocked users: mirrors followers' shape (blocker_id/blocked_id instead of
-- follower_id/following_id), but who-blocked-whom is private — unlike
-- followers, there's no "viewable by everyone" select policy.
create table if not exists public.blocked_users (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint blocked_users_no_self_block check (blocker_id <> blocked_id),
  constraint blocked_users_unique unique (blocker_id, blocked_id)
);

create index if not exists blocked_users_blocker_id_idx on public.blocked_users (blocker_id);
create index if not exists blocked_users_blocked_id_idx on public.blocked_users (blocked_id);

alter table public.blocked_users enable row level security;

drop policy if exists "Users can view their own blocks" on public.blocked_users;
create policy "Users can view their own blocks"
  on public.blocked_users for select
  using (auth.uid() = blocker_id);

drop policy if exists "Users can block as themselves" on public.blocked_users;
create policy "Users can block as themselves"
  on public.blocked_users for insert
  with check (auth.uid() = blocker_id);

drop policy if exists "Users can unblock their own blocks" on public.blocked_users;
create policy "Users can unblock their own blocks"
  on public.blocked_users for delete
  using (auth.uid() = blocker_id);

-- Post tags: one row per user @mentioned in a post's caption, recorded
-- separately from the caption text so the "tagged you in a post"
-- notification and any future "posts you're tagged in" list don't have to
-- re-parse @mentions out of free text. tagged_by is the post's author
-- (always the one typing the caption), tagged_user_id the mentioned user.
create table if not exists public.post_tags (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  tagged_user_id uuid not null references auth.users (id) on delete cascade,
  tagged_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint post_tags_unique unique (post_id, tagged_user_id)
);

create index if not exists post_tags_post_id_idx on public.post_tags (post_id);
create index if not exists post_tags_tagged_user_id_idx on public.post_tags (tagged_user_id);

alter table public.post_tags enable row level security;

drop policy if exists "Post tags are viewable by everyone" on public.post_tags;
create policy "Post tags are viewable by everyone"
  on public.post_tags for select
  using (true);

drop policy if exists "Users can tag others as the post author" on public.post_tags;
create policy "Users can tag others as the post author"
  on public.post_tags for insert
  with check (auth.uid() = tagged_by);

drop policy if exists "Post authors can remove their own tags" on public.post_tags;
create policy "Post authors can remove their own tags"
  on public.post_tags for delete
  using (auth.uid() = tagged_by);

-- Comment likes: mirrors post_likes' shape (one row per comment/user pair)
-- for the small heart on each comment row. Kept as its own table rather
-- than folded into post_likes since it likes a comment, not a post.
create table if not exists public.comment_likes (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint comment_likes_unique unique (comment_id, user_id)
);

create index if not exists comment_likes_comment_id_idx on public.comment_likes (comment_id);
create index if not exists comment_likes_user_id_idx on public.comment_likes (user_id);

alter table public.comment_likes enable row level security;

drop policy if exists "Comment likes are viewable by everyone" on public.comment_likes;
create policy "Comment likes are viewable by everyone"
  on public.comment_likes for select
  using (true);

drop policy if exists "Users can like comments as themselves" on public.comment_likes;
create policy "Users can like comments as themselves"
  on public.comment_likes for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can unlike comments as themselves" on public.comment_likes;
create policy "Users can unlike comments as themselves"
  on public.comment_likes for delete
  using (auth.uid() = user_id);

-- Account deletion: every table above FKs to auth.users(id) on delete
-- cascade, so removing the auth.users row alone cascades through profiles,
-- posts (and its own cascades to comments/post_likes/notifications/
-- saved_posts/reports/post_tags), scorecards, course_rankings, my_courses,
-- followers, friend_requests, blocked_users, and comment_likes. Deleting
-- from auth.users requires elevated privileges the client's anon/authenticated
-- role doesn't have, so this security-definer function (owned by postgres)
-- does it on the caller's behalf, scoped to auth.uid() so a user can only
-- ever delete themselves.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from auth.users where id = auth.uid();
end;
$$;

grant execute on function public.delete_own_account() to authenticated;

-- manual_entry marks a post whose course was typed by hand because
-- golfcourseapi.com's search came up empty (see PostScreen) rather than
-- picked from a search result — course_id is null either way, but this
-- distinguishes "no match yet, submitted for review" from any other
-- null-course_id post. sub_course_name is for golf complexes with multiple
-- distinct full courses under one name (e.g. PGA West's Stadium/Nicklaus/
-- Palmer courses) — unlike composite_name (one nine of a single course),
-- a sub-course is a whole separate course sharing the parent club_name.
alter table public.posts add column if not exists manual_entry boolean not null default false;
alter table public.posts add column if not exists sub_course_name text;

-- nine_name is PostScreen's "Which 9?" pick for a club golfcourseapi.com
-- lists as named nines: one nine ("Falls") for a 9-hole round, or two
-- joined with " + " ("Blue + Ridge") for an 18. Null for a standard 18.
alter table public.posts add column if not exists nine_name text;

-- App versions table removed (it was unused): the forced-update screen
-- checks MINIMUM_SUPPORTED_VERSION in src/services/appVersion.js against the
-- App Store lookup instead. Optional update notices go out as manual pushes
-- (scripts/send-update-notification.js).
drop table if exists public.app_versions;

-- Expo push token for this user's most recent device (see
-- src/services/pushNotifications.js). Set on launch once permission is
-- granted; read when someone likes/comments/follows/saves/tags them.
alter table public.profiles add column if not exists push_token text;

-- Course locations: a shared, map-dropped pin for a hand-typed course — one
-- with no golfcourseapi.com match, so no API coordinates and no course_id to
-- key off of (see posts.manual_entry). One row per course name, compared
-- case-insensitively, set from the Course Detail screen's "Drop pin on map"
-- flow. Readable by everyone; any signed-in user can place the first pin,
-- and only whoever placed it can move it afterwards.
create table if not exists public.course_locations (
  id uuid primary key default gen_random_uuid(),
  course_name text not null,
  latitude double precision not null,
  longitude double precision not null,
  city text,
  state text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists course_locations_name_idx
  on public.course_locations (lower(course_name));

alter table public.course_locations enable row level security;

drop policy if exists "Course locations are viewable by everyone" on public.course_locations;
create policy "Course locations are viewable by everyone"
  on public.course_locations for select
  using (true);

drop policy if exists "Signed-in users can pin a course" on public.course_locations;
create policy "Signed-in users can pin a course"
  on public.course_locations for insert
  with check (auth.uid() = created_by);

drop policy if exists "Users can move pins they placed" on public.course_locations;
create policy "Users can move pins they placed"
  on public.course_locations for update
  using (auth.uid() = created_by)
  with check (auth.uid() = created_by);

-- Course pin ownership + display string, set from the Course Detail screen's
-- in-screen "Place pin" flow. pin_placed_by is whoever placed the first pin
-- (backfilled from created_by for pins dropped before this column existed);
-- only they can move it. location_display is the reverse-geocoded
-- "City, ST" shown under the course name.
alter table public.course_locations
  add column if not exists pin_placed_by uuid references auth.users (id) on delete set null;
alter table public.course_locations
  add column if not exists location_display text;

update public.course_locations
  set pin_placed_by = created_by
  where pin_placed_by is null and created_by is not null;

drop policy if exists "Signed-in users can pin a course" on public.course_locations;
create policy "Signed-in users can pin a course"
  on public.course_locations for insert
  with check (auth.uid() = pin_placed_by);

-- A row whose placer is gone (pin_placed_by null, e.g. their account was
-- deleted) is up for grabs again: anyone signed in can claim it.
drop policy if exists "Users can move pins they placed" on public.course_locations;
create policy "Users can move pins they placed"
  on public.course_locations for update
  using (pin_placed_by is null or auth.uid() = pin_placed_by)
  with check (auth.uid() = pin_placed_by);

-- One row per course that has a geolocated post, per state — what the map's
-- All Courses / Near Me pins need from posts (see getAllCoursesInState in
-- src/services/stateCourses.js), without shipping one row per post. Keyed
-- the same way the app dedupes courses: course_id when there is one, else
-- the hand-typed name. security_invoker so posts' RLS still applies to
-- whoever queries it.
create or replace view public.course_post_locations
  with (security_invoker = true) as
select distinct on (state, coalesce(course_id, course_name))
  course_id, course_name, city, state, lat, lng
from public.posts
where lat is not null and lng is not null
order by state, coalesce(course_id, course_name), created_at;

grant select on public.course_post_locations to anon, authenticated;

-- Find Golfers (src/screens/FindGolfersScreen.js): profiles plus a live
-- follower count, so search results and suggestions can show and sort by
-- it without a per-row count query. security_invoker so profiles' and
-- followers' RLS still apply to whoever queries it.
create or replace view public.golfer_profiles
  with (security_invoker = true) as
select
  p.user_id,
  p.username,
  p.full_name,
  p.avatar_url,
  (select count(*) from public.followers f where f.following_id = p.user_id)::int as follower_count
from public.profiles p;

grant select on public.golfer_profiles to anon, authenticated;

-- Suggested golfers for the signed-in user, most-followed first, never
-- themselves. With p_states, only golfers who have a My Courses entry or
-- home state in one of those states ("Golfers Near You"); without,
-- everyone ("Popular on SaveitGolf"). p_min_followers drops golfers below
-- that many followers. Anyone the user already follows is excluded unless
-- p_include_followed, in which case they're still returned but ranked after
-- everyone not yet followed — so Find Golfers never comes up empty just
-- because the user follows every nearby or popular golfer. follower_count
-- is counted live from followers in golfer_profiles, so there's no stored
-- count to drift.
--
-- Dropped first: changing the argument list would otherwise leave older
-- versions behind as overloads, making RPC calls ambiguous.
drop function if exists public.suggested_golfers(text[], int);
drop function if exists public.suggested_golfers(text[], int, int);
create or replace function public.suggested_golfers(
  p_states text[] default null,
  p_limit int default 10,
  p_min_followers int default 0,
  p_include_followed boolean default false
)
returns setof public.golfer_profiles
language sql
stable
security invoker
set search_path = public
as $$
  select g.*
  from public.golfer_profiles g
  cross join lateral (
    select exists (
      select 1 from public.followers f
      where f.follower_id = auth.uid() and f.following_id = g.user_id
    ) as followed
  ) fl
  where g.user_id <> auth.uid()
    and (coalesce(p_include_followed, false) or not fl.followed)
    and (
      p_states is null
      or exists (
        select 1 from public.my_courses m
        where m.user_id = g.user_id and m.state = any (p_states)
      )
      or exists (
        select 1 from public.profiles p
        where p.user_id = g.user_id and p.home_state = any (p_states)
      )
    )
    and g.follower_count >= coalesce(p_min_followers, 0)
  order by fl.followed, g.follower_count desc, g.username
  limit least(greatest(coalesce(p_limit, 10), 1), 50);
$$;

grant execute on function public.suggested_golfers(text[], int, int, boolean) to authenticated;

-- Edit Score (src/components/scorecard/EditScoreModal.js): the owner's
-- manual override of a round's total strokes and of the course par its
-- +/- is measured against (e.g. when the course API had the wrong par).
-- Null means "use total_score / total_par as saved with the round".
alter table public.scorecards add column if not exists manual_total integer;
alter table public.scorecards add column if not exists manual_par integer;

-- Crop Photo (ScorecardCard → PhotoActionSheet): the scorecard photo as
-- first attached, before any crop. photo_url holds the current (possibly
-- cropped) photo; every crop is cut from original_photo_url so the frame
-- can always be widened again. Null on rows whose photo predates this
-- column — their photo_url is the original, and it's copied here on the
-- first crop.
alter table public.scorecards add column if not exists original_photo_url text;

-- False when the course wasn't found in the Golf Course API, so `pars` is
-- only the default fallback pattern — the card then shows every hole score
-- as a plain number with no birdie/bogey styling. Null on older rows, which
-- the app treats as "known" only if course_id is set.
alter table public.scorecards add column if not exists pars_known boolean;

-- One-off data fix (2026-10-21): golfcourseapi.com lists Country Club Of
-- Scranton as three ids, one per 18-hole pairing of its nines, and posts were
-- split across all three. The app now collapses same name + city search
-- results to the alphabetically lowest id (see dedupeCourseResults), which for
-- this club is vd09jtqh, so existing posts are merged onto that id. Safe to
-- re-run.
update public.posts
set course_id = 'vd09jtqh'
where course_id in ('ymtw3rar', 'yxemnkyt');

-- Course leaderboard paging (getScorecardsForCourse): the score shown and its
-- +/- par, honoring Edit Score's manual overrides, so the course page can
-- rank and page in the database instead of fetching every round.
alter table public.scorecards add column if not exists display_score integer
  generated always as (coalesce(manual_total, total_score)) stored;
alter table public.scorecards add column if not exists score_to_par integer
  generated always as (coalesce(manual_total, total_score) - coalesce(manual_par, total_par, 72)) stored;
create index if not exists scorecards_course_leaderboard_idx
  on public.scorecards (course_id, score_to_par, display_score, id);

-- Courses golfcourseapi.com doesn't have, added through the post screen's
-- "My course isn't listed" form (src/services/customCourses.js). Its id is
-- saved as posts.course_id like an API id, and the post screen's course
-- search lists these alongside API results, so everyone who posts at the
-- same unlisted course links to one id. One row per name + state + city,
-- ignoring case.
create table if not exists public.custom_courses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  state text not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create unique index if not exists custom_courses_name_state_city_idx
  on public.custom_courses (lower(name), state, lower(coalesce(city, '')));

alter table public.custom_courses enable row level security;

drop policy if exists "Custom courses are viewable by everyone" on public.custom_courses;
create policy "Custom courses are viewable by everyone"
  on public.custom_courses for select
  using (true);

drop policy if exists "Signed-in users can add a custom course" on public.custom_courses;
create policy "Signed-in users can add a custom course"
  on public.custom_courses for insert
  with check (auth.uid() = created_by);

-- Shot of the Week voting. Each Friday, calculate_shot_of_week() still pins
-- the top post by likes+comments+shares as a provisional winner, and it now
-- also picks five nominees (ranked by likes + comments*2 + saves*3) that
-- everyone can vote on that Friday. At Saturday 00:00 UTC, calculate_sotw_winner_from_votes()
-- replaces the provisional winner with whichever nominee got the most votes,
-- or with the top nominee by engagement if nobody voted. week_start is the
-- same key in all three tables: the UTC Friday the scoring window opened.
create table if not exists public.sotw_nominees (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts (id) on delete cascade,
  week_start date not null,
  created_at timestamptz default now()
);

-- Test weeks: hand-inserted nominee rows with is_test = true open voting in
-- the app immediately, any day of the week (see getCurrentSotwWeek in
-- src/services/shotOfWeek.js), and calculate_sotw_winner_from_votes()
-- ignores them, so a test can never become a real Shot of the Week. To run
-- a test, insert up to 5 rows with today's date:
--   insert into public.sotw_nominees (post_id, week_start, is_test)
--   values ('<post uuid>', current_date, true), ...;
-- and to clean up afterwards (every user sees a test week while it exists):
--   delete from public.sotw_votes v using public.sotw_nominees n
--     where n.is_test and v.week_start = n.week_start and v.post_id = n.post_id;
--   delete from public.sotw_nominees where is_test;
alter table public.sotw_nominees
  add column if not exists is_test boolean not null default false;

-- Makes the Friday job safe to re-run: a post is nominated once per week.
create unique index if not exists sotw_nominees_week_post_idx
  on public.sotw_nominees (week_start, post_id);

create table if not exists public.sotw_votes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (user_id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  week_start date not null,
  created_at timestamptz default now(),
  unique (user_id, week_start) -- one vote per user per week
);

create index if not exists sotw_votes_week_post_idx
  on public.sotw_votes (week_start, post_id);

alter table public.sotw_nominees enable row level security;
alter table public.sotw_votes enable row level security;

drop policy if exists "Signed-in users can view SOTW nominees" on public.sotw_nominees;
create policy "Signed-in users can view SOTW nominees"
  on public.sotw_nominees for select
  to authenticated
  using (true);

drop policy if exists "Signed-in users can view SOTW votes" on public.sotw_votes;
create policy "Signed-in users can view SOTW votes"
  on public.sotw_votes for select
  to authenticated
  using (true);

-- Users can only cast their own vote, and only for a post that's actually
-- a nominee that week. The update policy lets them change it (the app
-- upserts on (user_id, week_start)) under the same rules. No delete policy.
drop policy if exists "Users can cast their own SOTW vote" on public.sotw_votes;
create policy "Users can cast their own SOTW vote"
  on public.sotw_votes for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.sotw_nominees n
      where n.post_id = sotw_votes.post_id
        and n.week_start = sotw_votes.week_start
    )
  );

drop policy if exists "Users can change their own SOTW vote" on public.sotw_votes;
create policy "Users can change their own SOTW vote"
  on public.sotw_votes for update
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.sotw_nominees n
      where n.post_id = sotw_votes.post_id
        and n.week_start = sotw_votes.week_start
    )
  );

-- Finds the post with the highest combined likes+comments+shares created
-- in the most recently completed week (Friday 04:00 UTC -> Friday 04:00
-- UTC, i.e. Thursday 11pm EST / midnight EDT) and pins it as that week's
-- provisional Shot of the Week, then nominates that week's top five posts
-- by likes + comments*2 + saves*3 for the vote. week_start is keyed to the
-- UTC Friday the window opened.
create or replace function public.calculate_shot_of_week()
returns void as $$
declare
  window_end timestamptz := date_trunc('week', now()) + interval '4 days 4 hours';
  window_start timestamptz;
  winner_post_id uuid;
  winner_week_start date;
begin
  if now() < window_end then
    window_end := window_end - interval '7 days';
  end if;
  window_start := window_end - interval '7 days';
  winner_week_start := window_start::date;

  select id into winner_post_id
  from public.posts
  where created_at >= window_start and created_at < window_end
  order by (likes_count + comments_count + shares_count) desc, created_at desc
  limit 1;

  -- Insert-only: if the job re-runs for a week that already has a winner,
  -- leave it untouched. Saturday's vote count is what replaces it.
  if winner_post_id is not null then
    insert into public.shot_of_week (post_id, week_start)
    values (winner_post_id, winner_week_start)
    on conflict (week_start) do nothing;
  end if;

  insert into public.sotw_nominees (post_id, week_start)
  select id, winner_week_start
  from public.posts
  where created_at >= window_start and created_at < window_end
  order by (likes_count + comments_count * 2 + saves_count * 3) desc, created_at desc
  limit 5
  on conflict (week_start, post_id) do nothing;
end;
$$ language plpgsql security definer;

-- Shot of the Week winner notifications: an in-app row (type 'sotw') in the
-- winner's notification bell, plus an Expo push sent from the database via
-- pg_net. actor_id is the winner themselves (the column is required and
-- there's no "system" user).
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like', 'comment', 'share', 'mention', 'new_post', 'new_scorecard', 'tag', 'follow', 'save', 'repost', 'sotw'));

create extension if not exists pg_net;

-- Runs Saturday at 00:00 UTC: counts the votes in sotw_votes for the most
-- recent (non-test) week's nominees and makes the top-voted post that week's
-- Shot of the Week, replacing the provisional Friday pick. Ties go to the
-- nominee with more engagement. If nobody voted, the top nominee by
-- engagement wins. The app pins the winner to the top of everyone's feed all
-- Saturday and Sunday; its trophy badge stays on the profile grid permanently.
--
-- Then notifies the winner's creator once per week (re-runs don't repeat
-- it): an in-app notification row, and an Expo push to profiles.push_token.
-- A failed push never undoes the winner.
create or replace function public.calculate_sotw_winner_from_votes()
returns void as $$
declare
  target_week date;
  winner_post_id uuid;
  winner_user_id uuid;
  winner_token text;
  notified boolean;
begin
  select max(week_start) into target_week from public.sotw_nominees where not is_test;
  if target_week is null then
    return;
  end if;

  select n.post_id into winner_post_id
  from public.sotw_nominees n
  join public.posts p on p.id = n.post_id
  left join public.sotw_votes v
    on v.post_id = n.post_id and v.week_start = n.week_start
  where n.week_start = target_week
    and not n.is_test
  group by n.post_id, p.likes_count, p.comments_count, p.saves_count, p.created_at
  order by count(v.id) desc,
    (p.likes_count + p.comments_count * 2 + p.saves_count * 3) desc,
    p.created_at desc
  limit 1;

  if winner_post_id is null then
    return;
  end if;

  insert into public.shot_of_week (post_id, week_start)
  values (winner_post_id, target_week)
  on conflict (week_start) do update set post_id = excluded.post_id;

  select user_id into winner_user_id from public.posts where id = winner_post_id;
  if winner_user_id is null then
    return;
  end if;

  select exists (
    select 1 from public.notifications
    where type = 'sotw' and post_id = winner_post_id
  ) into notified;
  if notified then
    return;
  end if;

  insert into public.notifications (user_id, actor_id, type, post_id)
  values (winner_user_id, winner_user_id, 'sotw', winner_post_id);

  select push_token into winner_token from public.profiles where user_id = winner_user_id;
  if winner_token is not null and winner_token <> '' then
    begin
      perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        body := jsonb_build_object(
          'to', winner_token,
          'title', '🏆 Shot of the Week!',
          'body', 'Your post won Shot of the Week this week. Congrats!',
          'sound', 'default',
          'badge', 1,
          'data', jsonb_build_object('type', 'sotw', 'postId', winner_post_id)
        ),
        headers := jsonb_build_object('Accept', 'application/json', 'Content-Type', 'application/json')
      );
    exception when others then
      raise warning 'Shot of the Week push failed: %', sqlerrm;
    end;
  end if;
end;
$$ language plpgsql security definer;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'sotw-winner-from-votes') then
      perform cron.unschedule('sotw-winner-from-votes');
    end if;
    perform cron.schedule(
      'sotw-winner-from-votes',
      '0 0 * * 6',
      $cron$select public.calculate_sotw_winner_from_votes();$cron$
    );
  else
    raise notice 'pg_cron extension not installed -- enable it (Database > Extensions) then re-run this block to schedule the Saturday Shot of the Week vote count.';
  end if;
end $$;

-- Reposts: a user sharing someone else's post to their own followers'
-- feeds. user_id is the reposter's auth id (profiles.user_id, not
-- profiles.id, so auth.uid() = user_id works). The named foreign keys let
-- the app embed the reposter's profile and the post in one query.
-- Reposts never count toward Shot of the Week: calculate_shot_of_week()
-- only reads public.posts, so a repost can't be nominated or win, and
-- reposts_count isn't part of either scoring formula.
create table if not exists public.reposts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  post_id uuid not null,
  created_at timestamptz not null default now(),
  constraint reposts_user_id_profiles_fkey foreign key (user_id)
    references public.profiles (user_id) on delete cascade,
  constraint reposts_post_id_fkey foreign key (post_id)
    references public.posts (id) on delete cascade,
  unique (user_id, post_id)
);

create index if not exists reposts_user_created_idx
  on public.reposts (user_id, created_at desc);

alter table public.reposts enable row level security;

drop policy if exists "Reposts are public" on public.reposts;
create policy "Reposts are public"
  on public.reposts for select
  using (true);

-- Only your own repost, and never of your own post.
drop policy if exists "Users can repost" on public.reposts;
create policy "Users can repost"
  on public.reposts for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not exists (
      select 1 from public.posts p
      where p.id = reposts.post_id and p.user_id = auth.uid()
    )
  );

drop policy if exists "Users can undo repost" on public.reposts;
create policy "Users can undo repost"
  on public.reposts for delete
  to authenticated
  using (auth.uid() = user_id);

-- posts.reposts_count backs the count next to the feed's repost button,
-- same counter pattern as saves_count.
alter table public.posts add column if not exists reposts_count integer not null default 0;

update public.posts p
set reposts_count = (select count(*) from public.reposts r where r.post_id = p.id);

create or replace function public.handle_reposts_count_change()
returns trigger as $$
begin
  if (tg_op = 'INSERT') then
    update public.posts set reposts_count = reposts_count + 1 where id = new.post_id;
    return new;
  elsif (tg_op = 'DELETE') then
    update public.posts set reposts_count = greatest(reposts_count - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end;
$$ language plpgsql security definer;

drop trigger if exists reposts_count_after_insert on public.reposts;
create trigger reposts_count_after_insert
  after insert on public.reposts
  for each row execute function public.handle_reposts_count_change();

drop trigger if exists reposts_count_after_delete on public.reposts;
create trigger reposts_count_after_delete
  after delete on public.reposts
  for each row execute function public.handle_reposts_count_change();

-- Advanced scorecard mode (src/components/scorecard/AdvancedHoleEntry.js).
-- advanced_mode is the round's on/off switch; hole_stats holds one object per
-- hole, any value of which can be null when it wasn't recorded:
--   [{ "hole": 1, "putts": 2, "fairwayHit": true, "gir": false }, ...]
-- Kept on the scorecard row so the round and its stats save together and the
-- scorecards RLS policies above cover them. Older rows read as basic rounds.
-- The optional card photo is the existing photo_url / original_photo_url.
alter table public.scorecards add column if not exists advanced_mode boolean not null default false;
alter table public.scorecards add column if not exists hole_stats jsonb;
