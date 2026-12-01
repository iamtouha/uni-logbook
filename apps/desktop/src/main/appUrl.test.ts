import { describe, expect, it } from 'vitest'
import { isAppUrl } from './appUrl.ts'

const winFile =
  'C:\\Users\\me\\AppData\\Local\\Programs\\Uni Logbook\\resources\\app.asar\\out\\renderer\\index.html'
const winUrl =
  'file:///C:/Users/me/AppData/Local/Programs/Uni%20Logbook/resources/app.asar/out/renderer/index.html'
const win = { rendererFile: winFile, platform: 'win32' as const }

const macFile = '/Applications/Uni Logbook.app/Contents/Resources/app.asar/out/renderer/index.html'
const macUrl =
  'file:///Applications/Uni%20Logbook.app/Contents/Resources/app.asar/out/renderer/index.html'
const mac = { rendererFile: macFile, platform: 'darwin' as const }

describe('isAppUrl', () => {
  it('accepts the bundled page on Windows', () => {
    expect(isAppUrl(winUrl, win)).toBe(true)
    expect(isAppUrl(winUrl.replace('/C:/', '/c:/'), win)).toBe(true)
    expect(isAppUrl(`${winUrl}#/applications`, win)).toBe(true)
  })

  it('rejects other files on Windows', () => {
    expect(isAppUrl(winUrl.replace('index.html', 'other.html'), win)).toBe(false)
    expect(isAppUrl('file:///D:/evil/index.html', win)).toBe(false)
  })

  it('accepts only the bundled page on macOS', () => {
    expect(isAppUrl(macUrl, mac)).toBe(true)
    expect(isAppUrl(`${macUrl}#/today`, mac)).toBe(true)
    expect(isAppUrl(macUrl.replace('index.html', 'other.html'), mac)).toBe(false)
    expect(isAppUrl(macUrl.replace('/Uni%20', '/uni%20'), mac)).toBe(false)
  })

  it('compares origins when a dev server runs', () => {
    const dev = { ...mac, devServerUrl: 'http://localhost:5173' }
    expect(isAppUrl('http://localhost:5173/#/today', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false)
    expect(isAppUrl(macUrl, dev)).toBe(false)
  })

  it('rejects missing, malformed and remote URLs', () => {
    for (const raw of [undefined, '', 'not a url', 'https://example.com/', 'data:text/html,hi'])
      expect(isAppUrl(raw, win)).toBe(false)
  })
})
