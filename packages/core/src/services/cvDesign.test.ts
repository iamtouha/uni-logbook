// CV designs and themes: program CVs print with their master's design; theme
// knobs merge, reset with null, and never let free text into the CSS.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openTracker, type Tracker } from '../db/open.ts'
import { CV_DESIGNS, renderCvHtml } from '../shared/cv.ts'
import { CvTheme } from '../shared/schemas.ts'
import type { Ctx } from './context.ts'
import {
  createCv,
  createCvEntry,
  createCvSection,
  createCvVariant,
  resolveCvById,
  updateCv,
} from './cv.ts'
import { createProgram } from './programs.ts'

let dir: string
let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uni-cvd-'))
  tracker = openTracker(join(dir, 'tracker.db'))
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-29T04:00:00Z') }
})
afterEach(() => {
  tracker.close()
  rmSync(dir, { recursive: true, force: true })
})

it('prints a program CV with its master’s design and refuses design changes on it', async () => {
  const master = await createCv(ctx, { name: 'CV' })
  const p = await createProgram(ctx, { university: 'U', programName: 'P' })
  const variant = await createCvVariant(ctx, { baseId: master.id, programId: p.id })
  await updateCv(ctx, {
    id: master.id,
    patch: { layout: 'modern', paper: 'letter', theme: { accent: '#7a1f1f' } },
  })
  const m = await resolveCvById(ctx, variant.id)
  expect(m.layout).toBe('modern')
  expect(m.paper).toBe('letter')
  expect(m.theme.accent).toBe('#7a1f1f')
  await expect(
    updateCv(ctx, { id: variant.id, patch: { theme: { font: 'sans' } } }),
  ).rejects.toThrow(/master’s design/)
})

it('merges theme keys and resets one to the design default with null', async () => {
  const cv = await createCv(ctx, { name: 'CV', layout: 'academic' })
  await updateCv(ctx, { id: cv.id, patch: { theme: { dates: 'right', size: 11 } } })
  await updateCv(ctx, { id: cv.id, patch: { theme: { dates: null } } })
  const m = await resolveCvById(ctx, cv.id)
  expect(m.theme.size).toBe(11)
  expect(m.theme.dates).toBe(CV_DESIGNS.academic.defaults.dates)
})

it('accepts only a #rrggbb accent', () => {
  expect(CvTheme.safeParse({ accent: '#1f5f99' }).success).toBe(true)
  expect(CvTheme.safeParse({ accent: 'red;}body{display:none' }).success).toBe(false)
})

it('puts side sections in the sidebar column and numbers numbered sections', async () => {
  const cv = await createCv(ctx, { name: 'CV', layout: 'sidebar' })
  const skills = await createCvSection(ctx, {
    cvId: cv.id,
    title: 'Skills',
    kind: 'text',
    body: 'Python',
    side: true,
  })
  const pubs = await createCvSection(ctx, { cvId: cv.id, title: 'Publications', numbered: true })
  await createCvEntry(ctx, { sectionId: pubs.id, title: 'A paper' })
  const html = renderCvHtml(await resolveCvById(ctx, cv.id))
  const aside = html.slice(html.indexOf('<aside>'), html.indexOf('</aside>'))
  expect(aside).toContain(skills.title)
  expect(aside).not.toContain(pubs.title)
  expect(html).toContain('<section class="numbered"><h2>Publications</h2>')
})
