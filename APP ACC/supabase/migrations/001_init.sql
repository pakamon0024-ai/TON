-- =====================================================================
-- EV Charge Log — โครงสร้างฐานข้อมูลเริ่มต้น
-- รันทั้งไฟล์ใน Supabase SQL Editor ได้ทันที (รันครั้งเดียว)
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------- ประเภทข้อมูล ----------
create type user_role as enum ('admin','account','operator','viewer');
create type vehicle_status as enum ('active','maintenance','inactive');
create type doc_status as enum ('uploaded','processing','review','confirmed','failed');
create type session_status as enum ('draft','confirmed','void');
create type entry_source as enum ('manual','ocr');

-- ---------- โปรไฟล์ผู้ใช้ ----------
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  full_name text not null default '',
  role user_role not null default 'viewer',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  updated_by uuid
);

-- สร้างโปรไฟล์อัตโนมัติเมื่อมีผู้ใช้ใหม่ (ค่าเริ่มต้น = viewer)
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function handle_new_user();

-- อ่าน role ของผู้ใช้ปัจจุบัน
create or replace function app_role() returns user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

-- ---------- ตั้งค่าระบบ ----------
create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz default now(),
  updated_by uuid
);
insert into app_settings (key, value) values
  ('thresholds', '{"max_km": 600, "min_km_per_kwh": 0.5, "max_km_per_kwh": 3.0}'),
  ('gemini_enabled', 'false');

-- ---------- ข้อมูลหลัก ----------
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  plate_no text not null unique,
  plate_province text not null,
  brand_model text,
  battery_kwh numeric(8,2),
  yard text,
  status vehicle_status not null default 'active',
  initial_odometer numeric(10,1) not null default 0,
  created_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);

create table drivers (
  id uuid primary key default gen_random_uuid(),
  employee_code text not null unique,
  full_name text not null,
  nickname text,
  phone text,
  default_vehicle_id uuid references vehicles on delete set null,
  status text not null default 'active' check (status in ('active','inactive')),
  created_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);

create table charging_apps (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  default_price_per_kwh numeric(8,4),
  pdf_parser text,
  is_active boolean not null default true,
  created_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);

-- แอปชาร์จที่ใช้จริง (ราคาต่อหน่วยให้ตั้งในหน้า "ตั้งค่า")
insert into charging_apps (name, pdf_parser) values
  ('EA Anywhere', 'ea'),
  ('PTT EV Station PluZ', 'ptt'),
  ('EleXA', 'elexa'),
  ('Altervim', 'altervim'),
  ('อื่นๆ', 'generic');

-- ---------- ส่วนที่ 1 การโอนเงินเข้าแอป ----------
create table topups (
  id uuid primary key default gen_random_uuid(),
  transfer_date date not null default current_date,
  vehicle_id uuid not null references vehicles,
  driver_id uuid not null references drivers,
  app_id uuid not null references charging_apps,
  amount numeric(12,2) not null check (amount > 0),
  reference_no text,
  slip_url text,
  note text,
  created_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);
create index on topups (transfer_date desc);
create index on topups (vehicle_id, driver_id, app_id);

-- ---------- ส่วนที่ 2 เอกสาร PDF ----------
create table documents (
  id uuid primary key default gen_random_uuid(),
  file_path text not null,
  file_name text not null,
  file_hash text not null unique,
  file_size bigint,
  app_id uuid references charging_apps,
  status doc_status not null default 'uploaded',
  used_ocr boolean,
  raw_text text,
  parsed_json jsonb,
  error_message text,
  uploaded_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);
create index on documents (status, created_at desc);

-- ---------- ส่วนที่ 3 การชาร์จ ----------
create table charging_sessions (
  id uuid primary key default gen_random_uuid(),
  charged_at timestamptz not null,
  vehicle_id uuid not null references vehicles,
  driver_id uuid not null references drivers,
  app_id uuid not null references charging_apps,
  station_name text,
  kwh numeric(10,3) not null check (kwh > 0),
  price_per_kwh numeric(8,4) not null check (price_per_kwh >= 0),
  total_amount numeric(12,2) not null,
  odometer_prev numeric(10,1),
  odometer_current numeric(10,1) not null,
  distance_km numeric(10,1) generated always as (odometer_current - odometer_prev) stored,
  km_per_kwh numeric(8,3) generated always as ((odometer_current - odometer_prev) / nullif(kwh,0)) stored,
  baht_per_km numeric(8,3) generated always as (total_amount / nullif(odometer_current - odometer_prev,0)) stored,
  receipt_no text,
  source entry_source not null default 'manual',
  document_id uuid references documents on delete set null,
  status session_status not null default 'confirmed',
  is_flagged boolean not null default false,
  flag_reason text,
  created_by uuid references profiles default auth.uid(),
  created_at timestamptz default now(),
  updated_by uuid references profiles,
  updated_at timestamptz default now()
);
create index on charging_sessions (vehicle_id, charged_at desc);
create index on charging_sessions (charged_at desc);
create index on charging_sessions (document_id);
create unique index charging_sessions_receipt_uniq on charging_sessions (app_id, receipt_no)
  where receipt_no is not null and status <> 'void';

-- เติมเลขไมล์ก่อนหน้าอัตโนมัติ + ห้ามเลขไมล์ถอยหลัง + ติดธงผิดปกติ
create or replace function cs_before_write() returns trigger
language plpgsql as $$
declare
  v_th jsonb;
  v_batt numeric;
  v_dist numeric;
  v_kpk numeric;
  reasons text[] := '{}';
begin
  select coalesce(
    (select odometer_current from charging_sessions
      where vehicle_id = new.vehicle_id and status <> 'void'
        and charged_at < new.charged_at and id <> new.id
      order by charged_at desc limit 1),
    (select initial_odometer from vehicles where id = new.vehicle_id)
  ) into new.odometer_prev;

  if new.status <> 'void' and new.odometer_current <= new.odometer_prev then
    raise exception 'เลขไมล์ล่าสุด (%) ต้องมากกว่าเลขไมล์ก่อนหน้า (%)',
      new.odometer_current, new.odometer_prev;
  end if;

  select value into v_th from app_settings where key = 'thresholds';
  v_dist := new.odometer_current - new.odometer_prev;
  v_kpk := v_dist / nullif(new.kwh, 0);

  if v_dist > coalesce((v_th->>'max_km')::numeric, 600) then
    reasons := array_append(reasons, format('ระยะทาง %s กม. เกินเกณฑ์', v_dist));
  end if;
  if v_kpk < coalesce((v_th->>'min_km_per_kwh')::numeric, 0.5)
     or v_kpk > coalesce((v_th->>'max_km_per_kwh')::numeric, 3.0) then
    reasons := array_append(reasons, format('กม./kWh = %s นอกช่วงปกติ', round(v_kpk, 2)));
  end if;
  select battery_kwh into v_batt from vehicles where id = new.vehicle_id;
  if v_batt is not null and new.kwh > v_batt then
    reasons := array_append(reasons, format('ชาร์จ %s kWh เกินความจุแบต %s kWh', new.kwh, v_batt));
  end if;

  new.is_flagged := coalesce(array_length(reasons, 1), 0) > 0;
  new.flag_reason := nullif(array_to_string(reasons, ' · '), '');
  return new;
end $$;

create trigger trg_cs_before before insert or update on charging_sessions
for each row execute function cs_before_write();

-- บันทึกย้อนหลัง / แก้ไข / ยกเลิก: คำนวณ odometer_prev ของรายการถัดไปใหม่
create or replace function cs_after_write() returns trigger
language plpgsql as $$
declare nxt record;
begin
  if pg_trigger_depth() > 1 then return null; end if;

  select id, odometer_current, charged_at into nxt from charging_sessions
   where vehicle_id = new.vehicle_id and status <> 'void'
     and charged_at > new.charged_at and id <> new.id
   order by charged_at asc limit 1;
  if found then
    if new.status <> 'void' and nxt.odometer_current <= new.odometer_current then
      raise exception 'เลขไมล์ % ไม่สอดคล้อง: รายการชาร์จถัดไปของรถคันนี้ (%) มีเลขไมล์ % ซึ่งน้อยกว่าหรือเท่ากัน',
        new.odometer_current, to_char(nxt.charged_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI'), nxt.odometer_current;
    end if;
    update charging_sessions set odometer_current = odometer_current where id = nxt.id;
  end if;

  if tg_op = 'UPDATE' and (old.vehicle_id <> new.vehicle_id or old.charged_at <> new.charged_at) then
    select id into nxt from charging_sessions
     where vehicle_id = old.vehicle_id and status <> 'void'
       and charged_at > old.charged_at and id <> new.id
     order by charged_at asc limit 1;
    if found then
      update charging_sessions set odometer_current = odometer_current where id = nxt.id;
    end if;
  end if;
  return null;
end $$;

create trigger trg_cs_after after insert or update on charging_sessions
for each row execute function cs_after_write();

-- ---------- ยอดคงเหลือ แยกรถ × พนักงาน × แอป ----------
create or replace view v_wallet_balance with (security_invoker = true) as
with t as (
  select vehicle_id, driver_id, app_id, sum(amount) topup, 0::numeric spent
    from topups group by 1,2,3
  union all
  select vehicle_id, driver_id, app_id, 0, sum(total_amount)
    from charging_sessions where status = 'confirmed' group by 1,2,3
)
select vehicle_id, driver_id, app_id,
       sum(topup) total_topup, sum(spent) total_spent, sum(topup) - sum(spent) balance
  from t group by 1,2,3;

-- ---------- updated_at / updated_by อัตโนมัติ ----------
create or replace function set_updated_meta() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','app_settings','vehicles','drivers','charging_apps','topups','documents','charging_sessions']
  loop
    execute format('create trigger trg_%s_updated before update on %I for each row execute function set_updated_meta()', t, t);
  end loop;
end $$;

-- ---------- ประวัติการแก้ไข ----------
create table audit_logs (
  id bigserial primary key,
  table_name text,
  record_id text,
  action text,
  old_data jsonb,
  new_data jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz default now()
);
create index on audit_logs (table_name, record_id);

create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    insert into audit_logs (table_name, record_id, action, old_data)
    values (tg_table_name, coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'key'), 'delete', to_jsonb(old));
    return old;
  elsif tg_op = 'UPDATE' then
    insert into audit_logs (table_name, record_id, action, old_data, new_data)
    values (tg_table_name, coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'key'), 'update', to_jsonb(old), to_jsonb(new));
  else
    insert into audit_logs (table_name, record_id, action, new_data)
    values (tg_table_name, coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'key'), 'insert', to_jsonb(new));
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','app_settings','vehicles','drivers','charging_apps','topups','documents','charging_sessions']
  loop
    execute format('create trigger trg_%s_audit after insert or update or delete on %I for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- ---------- Row Level Security ----------
alter table profiles enable row level security;
alter table app_settings enable row level security;
alter table vehicles enable row level security;
alter table drivers enable row level security;
alter table charging_apps enable row level security;
alter table topups enable row level security;
alter table documents enable row level security;
alter table charging_sessions enable row level security;
alter table audit_logs enable row level security;

-- ทุก role อ่านได้
create policy read_all on profiles for select to authenticated using (true);
create policy read_all on app_settings for select to authenticated using (true);
create policy read_all on vehicles for select to authenticated using (true);
create policy read_all on drivers for select to authenticated using (true);
create policy read_all on charging_apps for select to authenticated using (true);
create policy read_all on topups for select to authenticated using (true);
create policy read_all on documents for select to authenticated using (true);
create policy read_all on charging_sessions for select to authenticated using (true);
create policy read_admin on audit_logs for select to authenticated using (app_role() = 'admin');

-- admin เขียนทุกตาราง
create policy admin_write on profiles for update to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');
create policy admin_write on app_settings for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');
create policy admin_write on vehicles for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');
create policy admin_write on drivers for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');
create policy admin_write on charging_apps for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

-- account เขียน topups
create policy topups_write on topups for all to authenticated
  using (app_role() in ('admin','account')) with check (app_role() in ('admin','account'));

-- operator เขียน documents และ charging_sessions
create policy documents_write on documents for all to authenticated
  using (app_role() in ('admin','operator')) with check (app_role() in ('admin','operator'));
create policy sessions_write on charging_sessions for all to authenticated
  using (app_role() in ('admin','operator')) with check (app_role() in ('admin','operator'));

-- ---------- Storage (private, เปิดดูผ่าน signed URL) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('charging-pdfs', 'charging-pdfs', false, 10485760, array['application/pdf']),
  ('slips', 'slips', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy evlog_read on storage.objects for select to authenticated
  using (bucket_id in ('charging-pdfs','slips'));
create policy evlog_pdf_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'charging-pdfs' and public.app_role() in ('admin','operator'));
create policy evlog_pdf_update on storage.objects for update to authenticated
  using (bucket_id = 'charging-pdfs' and public.app_role() in ('admin','operator'));
create policy evlog_slip_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'slips' and public.app_role() in ('admin','account'));
create policy evlog_delete on storage.objects for delete to authenticated
  using (bucket_id in ('charging-pdfs','slips') and public.app_role() in ('admin','operator','account'));
