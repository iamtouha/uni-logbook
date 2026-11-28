// IPC channel names. Kept free of runtime dependencies so the sandboxed
// preload can import it; the zod contract for each channel is in ./ipc.ts.
export const CHANNELS = [
  'app:getInfo',
  'backup:create',
  'backup:list',
  'shell:openExternal',
  'programs:list',
  'programs:get',
  'programs:create',
  'programs:update',
  'programs:delete',
  'programs:suggestions',
  'rankings:add',
  'rankings:update',
  'rankings:delete',
  'fields:list',
  'fields:usage',
  'fields:define',
  'fields:update',
  'fields:delete',
  'values:set',
  'values:attach',
  'values:detach',
  'templates:list',
  'templates:get',
  'templates:create',
  'templates:update',
  'templates:duplicate',
  'templates:delete',
  'templates:saveFromProgram',
  'templates:previewApply',
  'templates:apply',
  'templates:previewPush',
  'templates:push',
  'templates:export',
  'templates:import',
  'views:list',
  'views:create',
  'views:update',
  'views:delete',
] as const

export type Channel = (typeof CHANNELS)[number]

export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value)
}
