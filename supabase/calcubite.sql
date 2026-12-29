begin;
create table if not exists calcubite_orders (
 order_id text primary key, device_id text not null, amount integer not null,
 expires bigint not null, status text not null default 'pending',
 zapupi jsonb, razorpay jsonb, gateway text, paid_paise integer, pass_id uuid,
 created_at timestamptz default now()
);
create unique index if not exists cb_pending on calcubite_orders(device_id) where status='pending';
create table if not exists calcubite_passes (
 device_id text primary key, pass_id uuid not null unique default gen_random_uuid(),
 active boolean not null default true
);
alter table calcubite_passes add column if not exists expires_at bigint;
-- Existing passes have no payment timestamp. Give them one transition month.
update calcubite_passes set expires_at=floor(extract(epoch from now())*1000)+2592000000
 where expires_at is null;
alter table calcubite_passes alter column expires_at set not null;
create table if not exists calcubite_scans (
 device_id text primary key, used integer not null default 0, total bigint not null default 0
);
alter table calcubite_orders enable row level security;
alter table calcubite_passes enable row level security;
alter table calcubite_scans enable row level security;
revoke all on calcubite_orders,calcubite_passes,calcubite_scans from anon,authenticated;
grant all on calcubite_orders,calcubite_passes,calcubite_scans to service_role;

create or replace function cb_scan(d text,p uuid,n integer) returns boolean language plpgsql as $$
begin
 if exists(select from calcubite_passes where device_id=d and active and pass_id=p and expires_at>extract(epoch from clock_timestamp())*1000) then
   insert into calcubite_scans(device_id,total) values(d,1)
    on conflict(device_id) do update set total=calcubite_scans.total+1;
 elsif n>0 then
   insert into calcubite_scans values(d,1,1)
    on conflict(device_id) do update set used=calcubite_scans.used+1,total=calcubite_scans.total+1
    where calcubite_scans.used<n;
 else return false;
 end if;
 return found;
end $$;

create or replace function cb_manage(d text,operation text,duration bigint)
 returns uuid language plpgsql as $$
declare ts bigint := floor(extract(epoch from clock_timestamp())*1000); pid uuid;
begin
 if operation not in ('grant','extend','revoke') or duration<=0 then raise exception 'Invalid pass operation'; end if;
 insert into calcubite_passes as prev(device_id,active,expires_at)
 values(d,operation<>'revoke',case when operation='revoke' then ts else ts+duration end)
 on conflict(device_id) do update set active=excluded.active,
 pass_id=case when prev.active and excluded.active then prev.pass_id else excluded.pass_id end,
 expires_at=case when operation='revoke' or not prev.active or prev.expires_at<=ts then excluded.expires_at
                 when operation='extend' then prev.expires_at+duration else prev.expires_at end
 returning pass_id into pid;
 return pid;
end $$;

drop function if exists cb_settle(text,text,integer);
create or replace function cb_settle(o text,g text,a integer,duration bigint) returns void language plpgsql as $$
declare r calcubite_orders; pid uuid;
begin
 select * into strict r from calcubite_orders where order_id=o for update;
 if r.status='paid' then return; end if;
 pid:=cb_manage(r.device_id,'extend',duration);
 update calcubite_orders set status='paid',gateway=g,paid_paise=a,pass_id=pid where order_id=o;
end $$;
revoke execute on function cb_scan(text,uuid,integer),cb_manage(text,text,bigint),cb_settle(text,text,integer,bigint) from public,anon,authenticated;
grant execute on function cb_scan(text,uuid,integer),cb_manage(text,text,bigint),cb_settle(text,text,integer,bigint) to service_role;
create or replace function cb_reserve(r jsonb) returns jsonb language plpgsql as $$
declare x calcubite_orders;
begin
 insert into calcubite_orders(order_id,device_id,amount,expires)
 values(r->>'order_id',r->>'device_id',(r->>'amount')::integer,(r->>'expires')::bigint)
 on conflict do nothing returning * into x;
 if found then return to_jsonb(x); end if;
 return null;
end $$;
revoke execute on function cb_reserve(jsonb) from public,anon,authenticated;
grant execute on function cb_reserve(jsonb) to service_role;
commit;
