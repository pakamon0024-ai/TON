import { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Loader2, ShieldX } from 'lucide-react'
import { AuthProvider, useAuth } from './lib/auth'
import { MasterProvider } from './lib/master'
import { supabaseConfigured } from './lib/supabase'
import type { Role } from './lib/types'
import Layout from './components/Layout'
import { EmptyState } from './components/ui'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Topups from './pages/Topups'
import Documents from './pages/Documents'
import DocumentReview from './pages/DocumentReview'
import Sessions from './pages/Sessions'
import Vehicles from './pages/Vehicles'
import VehicleProfile from './pages/VehicleProfile'
import Drivers from './pages/Drivers'
import DriverProfile from './pages/DriverProfile'
import Reports from './pages/Reports'
import SettingsPage from './pages/Settings'

function Guard({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { role } = useAuth()
  if (roles && !roles.includes(role)) {
    return <EmptyState title="ไม่มีสิทธิ์เข้าถึงหน้านี้" desc="กรุณาติดต่อผู้ดูแลระบบหากต้องการสิทธิ์เพิ่มเติม" />
  }
  return <>{children}</>
}

function Protected() {
  const { session, loading } = useAuth()
  if (loading) return <div className="grid h-full place-items-center"><Loader2 className="h-8 w-8 animate-spin text-emerald-600" /></div>
  if (!session) return <Navigate to="/login" replace />
  return (
    <MasterProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="topups" element={<Guard roles={['admin', 'account']}><Topups /></Guard>} />
          <Route path="documents" element={<Guard roles={['admin', 'operator']}><Documents /></Guard>} />
          <Route path="documents/:id" element={<Guard roles={['admin', 'operator']}><DocumentReview /></Guard>} />
          <Route path="sessions" element={<Guard roles={['admin', 'operator']}><Sessions /></Guard>} />
          <Route path="vehicles" element={<Vehicles />} />
          <Route path="vehicles/:id" element={<VehicleProfile />} />
          <Route path="drivers" element={<Drivers />} />
          <Route path="drivers/:id" element={<DriverProfile />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<Guard roles={['admin']}><SettingsPage /></Guard>} />
          <Route path="*" element={<EmptyState title="ไม่พบหน้านี้" />} />
        </Route>
      </Routes>
    </MasterProvider>
  )
}

export default function App() {
  if (!supabaseConfigured) {
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-md rounded-xl border bg-white p-6 text-center shadow-sm">
          <ShieldX className="mx-auto h-10 w-10 text-amber-500" />
          <h1 className="mt-2 text-lg font-semibold">ยังไม่ได้ตั้งค่า Supabase</h1>
          <p className="mt-1 text-sm text-slate-600">
            สร้างไฟล์ <code>.env</code> แล้วใส่ <code>VITE_SUPABASE_URL</code> และ <code>VITE_SUPABASE_ANON_KEY</code> (ดู README.md)
          </p>
        </div>
      </div>
    )
  }
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/*" element={<Protected />} />
      </Routes>
    </AuthProvider>
  )
}
