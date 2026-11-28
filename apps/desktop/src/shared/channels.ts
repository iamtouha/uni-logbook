// IPC channel names. Kept free of runtime dependencies so the sandboxed
// preload can import it; the zod contract for each channel is in ./ipc.ts.
export const CHANNELS = [
  'app:getInfo',
  'backup:create',
  'backup:list',
  'shell:openExternal',
] as const

export type Channel = (typeof CHANNELS)[number]

export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value)
}
