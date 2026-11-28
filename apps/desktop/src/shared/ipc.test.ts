import { describe, expect, it } from 'vitest'
import { CHANNELS, isChannel } from './channels.ts'
import { contract } from './ipc.ts'

describe('IPC contract', () => {
  it('has a schema for every channel and no extras', () => {
    expect(Object.keys(contract).sort()).toEqual([...CHANNELS].sort())
  })

  it('rejects unknown channel names', () => {
    expect(isChannel('app:getInfo')).toBe(true)
    expect(isChannel('fs:readFile')).toBe(false)
    expect(isChannel(42)).toBe(false)
  })

  it('takes no input for the read channels', () => {
    expect(contract['app:getInfo'].input.safeParse(undefined).success).toBe(true)
    expect(contract['app:getInfo'].input.safeParse({ path: '/etc' }).success).toBe(false)
  })

  it('only opens http(s) links externally', () => {
    const open = contract['shell:openExternal'].input
    expect(open.safeParse({ url: 'https://example.org/apply' }).success).toBe(true)
    expect(open.safeParse({ url: 'http://example.org' }).success).toBe(true)
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'smb://host/share',
      'not a url',
    ]) {
      expect(open.safeParse({ url }).success, url).toBe(false)
    }
  })
})
