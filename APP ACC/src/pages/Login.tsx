import { FormEvent, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Zap } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { thaiError } from '@/lib/format'
import { Button, Field, Input } from '@/components/ui'

export default function Login() {
  const { session } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  if (session) return <Navigate to="/" replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (error) toast.error(thaiError(error))
  }

  return (
    <div className="grid min-h-full place-items-center bg-gradient-to-br from-emerald-50 to-slate-100 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-lg">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-600 text-white"><Zap className="h-6 w-6" /></div>
          <h1 className="text-xl font-semibold">EV Charge Log</h1>
          <p className="text-sm text-slate-500">ระบบบันทึกการชาร์จไฟรถ 6 ล้อ EV</p>
        </div>
        <Field label="อีเมล"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="รหัสผ่าน"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={busy}>เข้าสู่ระบบ</Button>
        <p className="text-center text-xs text-slate-400">ผู้ใช้ใหม่ให้ผู้ดูแลระบบเพิ่มบัญชีใน Supabase</p>
      </form>
    </div>
  )
}
