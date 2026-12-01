import type { Api } from '../../desktop/src/shared/ipc.ts'

declare global {
  interface Window {
    api: Api
  }
}

export {}
