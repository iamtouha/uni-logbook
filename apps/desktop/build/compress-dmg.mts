// Re-compresses the .dmg files in release/ with LZMA (ULMO, macOS 10.15+):
// about 18% smaller than electron-builder's bzip2, which is the best it offers.
// The .blockmap files describe the old bytes (only auto-update uses them), so
// they are removed. The dmg sha512 in latest-mac.yml goes stale too; the updater
// installs from the .zip, so nothing reads it. Does nothing on other platforms.
import { execFileSync } from 'node:child_process'
import { readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

if (process.platform === 'darwin') {
  const dir = join(import.meta.dirname, '..', 'release')
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (name.endsWith('.dmg.blockmap')) rmSync(file)
    if (!name.endsWith('.dmg')) continue
    const tmp = `${file}.ulmo.dmg`
    rmSync(tmp, { force: true })
    const before = statSync(file).size
    execFileSync('hdiutil', ['convert', file, '-format', 'ULMO', '-o', tmp, '-quiet'])
    renameSync(tmp, file)
    const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`
    console.log(`${name}: ${mb(before)} -> ${mb(statSync(file).size)}`)
  }
}
