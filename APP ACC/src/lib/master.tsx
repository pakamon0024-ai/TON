import { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react'
import { supabase } from './supabase'
import type { ChargingApp, Driver, Thresholds, Vehicle } from './types'

interface MasterCtx {
  vehicles: Vehicle[]; drivers: Driver[]; apps: ChargingApp[]
  thresholds: Thresholds; geminiEnabled: boolean
  vMap: Record<string, Vehicle>; dMap: Record<string, Driver>; aMap: Record<string, ChargingApp>
  yards: string[]
  loading: boolean
  reload: () => Promise<void>
  plate: (id?: string | null) => string
  driverName: (id?: string | null) => string
  appName: (id?: string | null) => string
  defaultDriverFor: (vehicleId: string) => Driver | undefined
}
const DEFAULT_TH: Thresholds = { max_km: 600, min_km_per_kwh: 0.5, max_km_per_kwh: 3 }
const Ctx = createContext<MasterCtx>(null as any)

export function MasterProvider({ children }: { children: ReactNode }) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [apps, setApps] = useState<ChargingApp[]>([])
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    const [v, d, a, s] = await Promise.all([
      supabase.from('vehicles').select('*').order('plate_no'),
      supabase.from('drivers').select('*').order('employee_code'),
      supabase.from('charging_apps').select('*').order('name'),
      supabase.from('app_settings').select('*'),
    ])
    setVehicles((v.data as Vehicle[]) ?? [])
    setDrivers((d.data as Driver[]) ?? [])
    setApps((a.data as ChargingApp[]) ?? [])
    setSettings(Object.fromEntries((s.data ?? []).map((r: any) => [r.key, r.value])))
    setLoading(false)
  }, [])
  useEffect(() => { reload() }, [reload])

  const value = useMemo<MasterCtx>(() => {
    const vMap = Object.fromEntries(vehicles.map((x) => [x.id, x]))
    const dMap = Object.fromEntries(drivers.map((x) => [x.id, x]))
    const aMap = Object.fromEntries(apps.map((x) => [x.id, x]))
    return {
      vehicles, drivers, apps, vMap, dMap, aMap, loading, reload,
      thresholds: { ...DEFAULT_TH, ...(settings.thresholds ?? {}) },
      geminiEnabled: settings.gemini_enabled === true,
      yards: [...new Set(vehicles.map((v) => v.yard).filter(Boolean) as string[])].sort(),
      plate: (id) => (id && vMap[id]?.plate_no) || '-',
      driverName: (id) => {
        const d = id && dMap[id]
        return d ? (d.nickname ? `${d.full_name} (${d.nickname})` : d.full_name) : '-'
      },
      appName: (id) => (id && aMap[id]?.name) || '-',
      defaultDriverFor: (vid) => drivers.find((d) => d.default_vehicle_id === vid && d.status === 'active'),
    }
  }, [vehicles, drivers, apps, settings, loading, reload])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export const useMaster = () => useContext(Ctx)
