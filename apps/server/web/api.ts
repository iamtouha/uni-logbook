// window.api for the browser: the same Api the Electron preload exposes
// (apps/desktop/src/preload/index.ts), over the self-hosted server's HTTP API.
// Native dialogs become file pickers and uploads; saved files become downloads.
import type { Channel } from '../../desktop/src/shared/channels.ts'
import type { Api } from '../../desktop/src/shared/ipc.ts'

type Effect =
  | { type: 'download'; url: string; name: string }
  | { type: 'open'; url: string }
  | { type: 'clipboard'; text: string }

type Reply = { ok: true; result: unknown; effects: Effect[] } | { ok: false; error: string }

const API_HEADER = { 'X-Uni-Logbook': '1' }

/** Channels whose desktop handler shows an open dialog: what the file picker accepts. */
const PICKERS: Partial<Record<Channel, { accept: string; multiple: boolean }>> = {
  'backup:pick': { accept: '.zip', multiple: false },
  'templates:import': { accept: '.json', multiple: false },
  'import:open': { accept: '.xlsx,.csv', multiple: false },
  'email:pick': { accept: '.eml,.msg', multiple: true },
  'files:add': { accept: '', multiple: true },
}

/** Files dropped on the page, by the placeholder path pathForFile gave them. */
const dropped = new Map<string, File>()
const PENDING = 'upload-pending://'

/** Opens the browser's file picker; [] when the user cancels. */
function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    input.addEventListener('change', () => {
      resolve([...(input.files ?? [])])
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve([])
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}

async function upload(file: File): Promise<string> {
  const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    headers: { ...API_HEADER, 'Content-Type': 'application/octet-stream' },
    body: file,
  })
  if (!res.ok) throw new Error((await res.text()) || `Upload failed (${res.status})`)
  return ((await res.json()) as { id: string }).id
}

function apply(effect: Effect): void {
  if (effect.type === 'download') {
    const a = document.createElement('a')
    a.href = effect.url
    a.download = effect.name
    document.body.append(a)
    a.click()
    a.remove()
  } else if (effect.type === 'open') {
    openTab(effect.url)
  } else {
    void navigator.clipboard.writeText(effect.text)
  }
}

function openTab(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

async function post(channel: Channel, input: unknown, uploads: string[] = []): Promise<unknown> {
  const res = await fetch(`/api/invoke/${encodeURIComponent(channel)}`, {
    method: 'POST',
    headers: {
      ...API_HEADER,
      'Content-Type': 'application/json',
      ...(uploads.length ? { 'X-Uploads': uploads.join(',') } : {}),
    },
    body: JSON.stringify({ input }),
  })
  let reply: Reply
  try {
    reply = (await res.json()) as Reply
  } catch {
    throw new Error(res.status === 401 ? 'Sign in again' : `The server answered ${res.status}`)
  }
  if (!reply.ok) throw new Error(reply.error)
  for (const effect of reply.effects) apply(effect)
  // A saved file went to the browser's downloads: show its name, not the server's temp path.
  const download = reply.effects.find((e) => e.type === 'download')
  const result = reply.result
  if (download && result && typeof result === 'object' && 'path' in result) {
    return { ...result, path: `your downloads (${download.name})` }
  }
  return result
}

/** Uploads dropped files named by placeholder paths and swaps in their upload paths. */
async function resolveDropped(paths: string[]): Promise<string[]> {
  return Promise.all(
    paths.map(async (p) => {
      const file = dropped.get(p)
      if (!file) return p
      dropped.delete(p)
      return `upload://${await upload(file)}/${file.name}`
    }),
  )
}

async function invoke(channel: Channel, input: unknown): Promise<unknown> {
  const picker = PICKERS[channel]
  if (picker) {
    const files = await pickFiles(picker.accept, picker.multiple)
    if (files.length === 0) return post(channel, input)
    const ids = await Promise.all(files.map(upload))
    return post(channel, input, ids)
  }
  if (channel === 'files:addPaths' || channel === 'email:read') {
    const i = input as { paths: string[] }
    return post(channel, { ...i, paths: await resolveDropped(i.paths) })
  }
  return post(channel, input)
}

/** Channels the browser handles itself, synchronously, while the click still counts as one. */
function local(channel: Channel, input: unknown): Promise<unknown> | null {
  switch (channel) {
    case 'shell:openExternal': {
      const { url } = input as { url: string }
      if (isHttpUrl(url)) openTab(url)
      return Promise.resolve(undefined)
    }
    case 'clipboard:writeText':
      return navigator.clipboard.writeText((input as { text: string }).text).then(() => undefined)
    case 'files:open':
    case 'files:quickLook':
      openTab(`/api/files/${encodeURIComponent((input as { id: string }).id)}`)
      return Promise.resolve(undefined)
    default:
      return null
  }
}

function platform(): string {
  const ua = navigator.userAgent
  if (/Mac|iPhone|iPad/.test(ua)) return 'darwin'
  if (/Windows/.test(ua)) return 'win32'
  return 'linux'
}

const dataListeners = new Set<() => void>()
let source: EventSource | null = null
function listen(): void {
  if (source) return
  source = new EventSource('/api/events')
  source.addEventListener('data-changed', () => {
    for (const l of dataListeners) l()
  })
  // After a reconnect (server restart, laptop sleep) the data may have moved on.
  let first = true
  source.addEventListener('open', () => {
    if (!first) for (const l of dataListeners) l()
    first = false
  })
}

const api: Api = {
  invoke: ((channel: Channel, input?: unknown) =>
    local(channel, input) ?? invoke(channel, input)) as Api['invoke'],
  onDataChanged(listener) {
    dataListeners.add(listener)
    listen()
    return () => dataListeners.delete(listener)
  },
  // Updates come from a newer image, never from the page.
  onUpdateStatus: () => () => {},
  platform: platform(),
  host: 'web',
  pathForFile(file) {
    const path = `${PENDING}${crypto.randomUUID()}/${file.name}`
    dropped.set(path, file)
    return path
  },
}

window.api = api
