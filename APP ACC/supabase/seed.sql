-- =====================================================================
-- ข้อมูลตัวอย่างสำหรับทดสอบเท่านั้น — ห้ามรันในฐานข้อมูลใช้งานจริง
-- รันหลัง 001_init.sql ใน Supabase SQL Editor ของโปรเจกต์ทดสอบ
-- =====================================================================

update charging_apps set default_price_per_kwh = 7.5  where name = 'EA Anywhere';
update charging_apps set default_price_per_kwh = 7.0  where name = 'PTT EV Station PluZ';
update charging_apps set default_price_per_kwh = 6.5  where name = 'EleXA';
update charging_apps set default_price_per_kwh = 7.2  where name = 'Altervim';

insert into vehicles (plate_no, plate_province, brand_model, battery_kwh, yard, initial_odometer) values
  ('TEST-0001', 'ฉะเชิงเทรา', 'ทดสอบ EV 6 ล้อ A', 200, 'ABC', 10000),
  ('TEST-0002', 'ฉะเชิงเทรา', 'ทดสอบ EV 6 ล้อ A', 200, 'ARC', 25000),
  ('TEST-0003', 'ชลบุรี',     'ทดสอบ EV 6 ล้อ B', 280, 'APC', 5000);

insert into drivers (employee_code, full_name, nickname, phone, default_vehicle_id)
select 'T001', 'ทดสอบ หนึ่ง', 'หนึ่ง', '0800000001', id from vehicles where plate_no = 'TEST-0001';
insert into drivers (employee_code, full_name, nickname, phone, default_vehicle_id)
select 'T002', 'ทดสอบ สอง', 'สอง', '0800000002', id from vehicles where plate_no = 'TEST-0002';
insert into drivers (employee_code, full_name, nickname, phone, default_vehicle_id)
select 'T003', 'ทดสอบ สาม', 'สาม', '0800000003', id from vehicles where plate_no = 'TEST-0003';

-- โอนเงินเข้าแอป
insert into topups (transfer_date, vehicle_id, driver_id, app_id, amount, reference_no, note)
select current_date - 10, v.id, d.id, a.id, 5000, 'TEST-TRF-01', 'ข้อมูลทดสอบ'
from vehicles v join drivers d on d.default_vehicle_id = v.id, charging_apps a
where a.name = 'EA Anywhere';

-- การชาร์จ (เลขไมล์ก่อนหน้าเติมโดย trigger)
insert into charging_sessions (charged_at, vehicle_id, driver_id, app_id, kwh, price_per_kwh, total_amount, odometer_current, receipt_no, station_name)
select now() - interval '8 days', v.id, d.id, a.id, 150, 7.5, 1125, v.initial_odometer + 220, 'TEST-R-' || v.plate_no || '-1', 'สถานีทดสอบ'
from vehicles v join drivers d on d.default_vehicle_id = v.id, charging_apps a
where a.name = 'EA Anywhere';

insert into charging_sessions (charged_at, vehicle_id, driver_id, app_id, kwh, price_per_kwh, total_amount, odometer_current, receipt_no, station_name)
select now() - interval '3 days', v.id, d.id, a.id, 160, 7.5, 1200, v.initial_odometer + 220 + 250, 'TEST-R-' || v.plate_no || '-2', 'สถานีทดสอบ'
from vehicles v join drivers d on d.default_vehicle_id = v.id, charging_apps a
where a.name = 'EA Anywhere';
