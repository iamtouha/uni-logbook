import { useEffect, useMemo, useState } from 'react'
import type { Channel } from '../../../shared/channels.ts'
import type { Input, Output } from '../../../shared/ipc.ts'

/** Electron prefixes errors thrown in main; show only the message. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/, '')
}

export function call<C extends Channel>(channel: C, input?: Input<C>): Promise<Output<C>> {
  const invoke = window.api.invoke as (c: Channel, i?: unknown) => Promise<Output<C>>
  return invoke(channel, input)
}

// Any successful write tells every open query to refetch, and so does a write
// by the MCP server (main polls PRAGMA data_version and sends an event).
const changes = new EventTarget()

export function invalidate(): void {
  changes.dispatchEvent(new Event('change'))
}

window.api.onDataChanged(invalidate)

/** Calls a write channel and refreshes all queries on success. */
export async function mutate<C extends Channel>(channel: C, input?: Input<C>): Promise<Output<C>> {
  const result = await call(channel, input)
  invalidate()
  return result
}

export type Query<T> = { data: T | undefined; error: string | null; loading: boolean }

/** Fetches a read channel; refetches when its input changes or after any mutation. */
export function useQuery<C extends Channel>(
  channel: C,
  input?: Input<C>,
  enabled = true,
): Query<Output<C>> {
  const key = JSON.stringify(input ?? null)
  const stableInput = useMemo(() => JSON.parse(key) as Input<C> | null, [key])
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<Query<Output<C>>>({
    data: undefined,
    error: null,
    loading: true,
  })

  useEffect(() => {
    const bump = () => setTick((t) => t + 1)
    changes.addEventListener('change', bump)
    return () => changes.removeEventListener('change', bump)
  }, [])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    call(channel, stableInput ?? undefined).then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false })
      },
      (err: unknown) => {
        if (!cancelled) setState((s) => ({ ...s, error: errorMessage(err), loading: false }))
      },
    )
    return () => {
      cancelled = true
    }
  }, [channel, stableInput, tick, enabled])

  return state
}
