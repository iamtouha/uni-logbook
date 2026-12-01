// CV PDFs on the server: headless Chromium (the image's Debian package) prints
// core's CV HTML, the same way the desktop app's hidden window does. The HTML
// is our own with all text escaped; JavaScript is off and every network
// request is refused, so the page can only lay out what it was given.
import type { PaperSize } from '@uni/core'
import type { Browser } from 'puppeteer-core'

export function createPdfRenderer(executablePath: string) {
  let browser: Promise<Browser> | null = null

  function launch(): Promise<Browser> {
    browser ??= import('puppeteer-core')
      .then(({ launch }) =>
        launch({
          executablePath,
          headless: true,
          // The container is the sandbox: Chromium's own needs privileges Docker
          // does not grant by default. The page runs no script and loads nothing.
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
        }),
      )
      .then((b) => {
        b.on('disconnected', () => (browser = null))
        return b
      })
      .catch((err: unknown) => {
        browser = null
        throw new Error(`CV PDFs need Chromium at ${executablePath}: ${(err as Error).message}`)
      })
    return browser
  }

  async function render(html: string, paper: PaperSize): Promise<Uint8Array> {
    const page = await (await launch()).newPage()
    try {
      await page.setJavaScriptEnabled(false)
      await page.setRequestInterception(true)
      page.on('request', (req) => void req.abort())
      await page.setContent(html, { waitUntil: 'load' })
      return await page.pdf({
        format: paper === 'letter' ? 'Letter' : 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      })
    } finally {
      await page.close()
    }
  }

  async function close(): Promise<void> {
    const b = await browser?.catch(() => null)
    browser = null
    await b?.close()
  }

  return { render, close }
}
