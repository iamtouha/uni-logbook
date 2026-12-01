// CV PDFs: the CV's HTML (core renderCvHtml, all text escaped) is printed by a
// hidden, sandboxed window with JavaScript off. The export queue is in
// ../backend/exports.ts.
import { BrowserWindow } from 'electron'
import type { PaperSize } from '@uni/core'

export async function renderPdf(html: string, paper: PaperSize): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
      spellcheck: false,
    },
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`)
    return await win.webContents.printToPDF({
      pageSize: paper === 'letter' ? 'Letter' : 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    })
  } finally {
    win.destroy()
  }
}
