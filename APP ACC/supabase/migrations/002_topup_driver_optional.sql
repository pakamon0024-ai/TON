-- เงินโอนเข้าแอป: ไม่บังคับระบุพนักงาน (นำเข้าจาก Excel ที่ไม่มีชื่อพนักงานได้ แล้วกรอกเพิ่มภายหลัง)
alter table topups alter column driver_id drop not null;
