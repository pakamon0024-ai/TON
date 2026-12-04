import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  FileBarChart, FileUp, LayoutDashboard, LogOut, MoreHorizontal, Settings, Truck, Users, Wallet, Zap,
} from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { ROLE_LABEL, type Role } from '@/lib/types'
import { cn, Sheet } from './ui'

const ALL: Role[] = ['admin', 'account', 'operator', 'viewer']
export const MENU = [
  { to: '/', label: 'ภาพรวม', short: 'ภาพรวม', icon: LayoutDashboard, roles: ALL },
  { to: '/topups', label: 'โอนเงินเข้าแอป', short: 'โอนเงิน', icon: Wallet, roles: ['admin', 'account'] as Role[] },
  { to: '/documents', label: 'อัปโหลด PDF', short: 'PDF', icon: FileUp, roles: ['admin', 'operator'] as Role[] },
  { to: '/sessions', label: 'บันทึกการชาร์จ', short: 'ชาร์จ', icon: Zap, roles: ['admin', 'operator'] as Role[] },
  { to: '/vehicles', label: 'รถ', short: 'รถ', icon: Truck, roles: ALL },
  { to: '/drivers', label: 'พนักงาน', short: 'พนักงาน', icon: Users, roles: ALL },
  { to: '/reports', label: 'รายงาน', short: 'รายงาน', icon: FileBarChart, roles: ALL },
  { to: '/settings', label: 'ตั้งค่า', short: 'ตั้งค่า', icon: Settings, roles: ['admin'] as Role[] },
]
const BOTTOM = ['/', '/topups', '/documents', '/sessions']

export default function Layout() {
  const { profile, role, signOut } = useAuth()
  const [more, setMore] = useState(false)
  const loc = useLocation()
  const items = MENU.filter((m) => m.roles.includes(role))
  const bottom = items.filter((m) => BOTTOM.includes(m.to))
  const rest = items.filter((m) => !BOTTOM.includes(m.to))
  const isActive = (to: string) => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))

  return (
    <div className="min-h-full md:flex">
      {/* Sidebar เดสก์ท็อป */}
      <aside className="no-print sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-600 text-white"><Zap className="h-5 w-5" /></div>
          <div>
            <p className="font-semibold leading-tight">EV Charge Log</p>
            <p className="text-xs text-slate-500">ค่าไฟชาร์จรถ 6 ล้อ</p>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {items.map((m) => (
            <NavLink key={m.to} to={m.to} end={m.to === '/'}
              className={({ isActive }) => cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
                isActive ? 'bg-emerald-50 text-emerald-700' : 'text-slate-600 hover:bg-slate-100')}>
              <m.icon className="h-4.5 w-4.5" />{m.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <p className="truncate px-2 text-sm font-medium">{profile?.full_name || profile?.email}</p>
          <p className="px-2 text-xs text-slate-500">{ROLE_LABEL[role]}</p>
          <button onClick={signOut} className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-600 hover:bg-slate-100">
            <LogOut className="h-4 w-4" /> ออกจากระบบ
          </button>
        </div>
      </aside>

      <main className="print-area min-w-0 flex-1 px-3 pt-4 pb-24 md:px-8 md:py-6">
        <Outlet />
      </main>

      {/* Bottom nav มือถือ */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
        style={{ gridTemplateColumns: `repeat(${bottom.length + 1}, minmax(0, 1fr))` }}>
        {bottom.map((m) => (
          <NavLink key={m.to} to={m.to} end={m.to === '/'}
            className={({ isActive }) => cn('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-emerald-700' : 'text-slate-500')}>
            <m.icon className="h-5 w-5" />{m.short}
          </NavLink>
        ))}
        <button onClick={() => setMore(true)}
          className={cn('flex flex-col items-center gap-0.5 py-2 text-[11px]', rest.some((m) => isActive(m.to)) ? 'text-emerald-700' : 'text-slate-500')}>
          <MoreHorizontal className="h-5 w-5" />เพิ่มเติม
        </button>
      </nav>

      <Sheet open={more} onClose={() => setMore(false)} title="เมนูเพิ่มเติม">
        <div className="grid grid-cols-3 gap-2">
          {rest.map((m) => (
            <NavLink key={m.to} to={m.to} onClick={() => setMore(false)}
              className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 p-3 text-sm text-slate-700 active:bg-emerald-50">
              <m.icon className="h-6 w-6 text-emerald-600" />{m.label}
            </NavLink>
          ))}
        </div>
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm">
          <p className="font-medium">{profile?.full_name || profile?.email}</p>
          <p className="text-xs text-slate-500">{ROLE_LABEL[role]}</p>
          <button onClick={signOut} className="mt-2 flex items-center gap-2 text-red-600"><LogOut className="h-4 w-4" /> ออกจากระบบ</button>
        </div>
      </Sheet>
    </div>
  )
}
