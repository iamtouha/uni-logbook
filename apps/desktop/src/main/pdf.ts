// CV PDFs: the CV's HTML (core renderCvHtml, all text escaped) is printed by a
// hidden, sandboxed window with JavaScript off. Export requests from the app
// and from MCP clients wait in cv_export_job; this process works through them.
import { BrowserWindow } from 'electron'
import * as core from '@uni/core'
import type { Ctx, PaperSize, Tracker } from '@uni/core'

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

/** The PDF of a CV as it prints now. */
export async function cvPdf(ctx: Ctx, cvId: string): Promise<{ bytes: Buffer; name: string }> {
  const model = await core.resolveCvById(ctx, cvId)
  return { bytes: await renderPdf(core.renderCvHtml(model), model.paper), name: model.name }
}

/**
 * Renders queued exports one at a time; `run` may be called as often as
 * convenient (after every write, when the MCP server writes, at launch).
 */
export function createExportRunner(tracker: () => Tracker, changed: () => void) {
  let running: Promise<void> | null = null
  let again = false

  async function drain(): Promise<void> {
    const t = tracker()
    const jobs = await core.queuedExportJobs({ tracker: t, actor: 'ui' })
    for (const job of jobs) {
      // Attributed to whoever asked (an MCP client's export shows as theirs).
      const ctx: Ctx = {
        tracker: t,
        actor: job.actor,
        clientName: job.clientName,
        sessionId: job.sessionId,
        batchId: job.batchId ?? crypto.randomUUID(),
      }
      try {
        const { bytes } = await cvPdf(ctx, job.cvId)
        const stored = await core.storeCvExport(ctx, job, bytes)
        await core.finishExportJob(ctx, job.id, { fileId: stored.id })
      } catch (err) {
        console.error('[cv export]', err)
        await core.finishExportJob(ctx, job.id, {
          error: err instanceof Error ? err.message : 'Export failed',
        })
      }
      changed()
    }
  }

  /** Resolves when the current pass is done; a call during a pass schedules another. */
  function run(): Promise<void> {
    if (running) {
      again = true
      return running
    }
    running = drain()
      .catch((err: unknown) => console.error('[cv export]', err))
      .finally(() => {
        running = null
        if (again) {
          again = false
          void run()
        }
      })
    return running
  }

  return { run }
}
