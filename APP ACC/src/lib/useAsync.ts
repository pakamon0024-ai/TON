import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { thaiError } from './format'

export function useAsync<T>(fn: () => Promise<T>, deps: any[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const id = ++seq.current
    setLoading(true)
    try {
      const r = await fn()
      if (id === seq.current) setData(r)
    } catch (e) {
      if (id === seq.current) toast.error(thaiError(e))
    } finally {
      if (id === seq.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { reload() }, [reload])
  return { data, loading, reload, setData }
}
