import { describe, expect, it } from 'vitest'
import { updateMode } from './updater.ts'

describe('updateMode', () => {
  it('is off in development runs', () => {
    expect(updateMode({ packaged: false, platform: 'win32', macDeveloperIdSigned: false })).toBe(
      'off',
    )
  })

  it('installs on Windows without a signature', () => {
    expect(updateMode({ packaged: true, platform: 'win32', macDeveloperIdSigned: false })).toBe(
      'install',
    )
  })

  it('installs on macOS only with a Developer ID signature, else only notifies', () => {
    expect(updateMode({ packaged: true, platform: 'darwin', macDeveloperIdSigned: true })).toBe(
      'install',
    )
    expect(updateMode({ packaged: true, platform: 'darwin', macDeveloperIdSigned: false })).toBe(
      'notify',
    )
  })
})
