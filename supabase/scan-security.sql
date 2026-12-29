begin;
alter table calcubite_passes add column if not exists expires_at bigint;
-- Existing passes have no payment timestamp. Give them one transition month.
update calcubite_passes set expires_at=floor(extract(epoch from now())*1000)+2592000000
 where expires_at is null;
alter table calcubite_passes alter column expires_at set not null;
create table if not exists calcubite_scan_cache(hash text primary key,result jsonb,provider text,expires bigint);
create table if not exists calcubite_settings(name text primary key,enabled boolean);
create table if not exists calcubite_abuse(id bigint generated always as identity primary key,type text,device_hash text,ip_hash text,created_at timestamptz default now());
create table if not exists calcubite_limits(bucket text primary key,hits int,expires bigint);
create table if not exists calcubite_free_ips(ip_hash text primary key);
create table if not exists calcubite_scan_events(id bigint generated always as identity primary key,device_hash text,provider text,cache_hit boolean,created_at timestamptz default now());
do $$
declare t text;
begin
 foreach t in array array['scan_cache','settings','abuse','limits','free_ips','scan_events'] loop
   execute format('alter table calcubite_%I enable row level security',t);
   execute format('revoke all on calcubite_%I from public,anon,authenticated',t);
   execute format('grant all on calcubite_%I to service_role',t);
 end loop;
end $$;
create or replace function cb_limit(b text,ms bigint,cap integer) returns boolean language plpgsql as $$
declare ts bigint := floor(extract(epoch from now())*1000);
begin
 insert into calcubite_limits as l values(b,1,ts+ms)
 on conflict(bucket) do update set hits=case when l.expires<=ts then 1 else l.hits+1 end,
 expires=case when l.expires<=ts then ts+ms else l.expires end
 where l.expires<=ts or l.hits<cap;
 return found;
end $$;
create or replace function cb_claim(d text,p uuid,h text) returns boolean language plpgsql as $$
begin
 if exists(select from calcubite_passes where device_id=d and active and expires_at<=extract(epoch from clock_timestamp())*1000) then return false; end if;
 if p is not null then return cb_scan(d,p,0); end if;
 insert into calcubite_free_ips values(h) on conflict do nothing;
 if not found then return false; end if;
 if cb_scan(d,null,1) then return true; end if;
 delete from calcubite_free_ips where ip_hash=h;
 return false;
end $$;
create or replace function cb_release_free(d text,h text) returns boolean language plpgsql as $$
begin
 delete from calcubite_free_ips where ip_hash=h;
 update calcubite_scans set used=greatest(used-1,0),total=greatest(total-1,0) where device_id=d and used>0;
 return true;
end $$;
revoke execute on function cb_limit(text,bigint,integer),cb_claim(text,uuid,text),cb_release_free(text,text) from public,anon,authenticated;
grant execute on function cb_limit(text,bigint,integer),cb_claim(text,uuid,text),cb_release_free(text,text) to service_role;
commit;
