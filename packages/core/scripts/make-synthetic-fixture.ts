// Writes fixtures/Application_Tracker_2027.synthetic.xlsx: the layout of the
// real Application_Tracker_2027.xlsx (sheet "Applications", same headers)
// with clearly fictional rows, for importer tests. Run with
// `npm run fixture:synthetic -w @uni/core`.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

export const HEADERS = [
  'Tier',
  'Country',
  'Degree',
  'University & department',
  'QS 2027',
  'Professor / supervisor',
  'Topic fit',
  'Lab',
  'Funding route: central or professor grant',
  'GRE',
  'No. of LORs',
  'Summer 2027 deadline',
  'Fall 2027 deadline',
  'Deadline note',
  'Status',
] as const

type Cell = ExcelJS.CellValue
const link = (text: string, hyperlink: string): Cell => ({ text, hyperlink })
const day = (iso: string): Cell => new Date(`${iso}T00:00:00.000Z`)

// Every name, university and URL below is invented (example.edu / example.org).
export const ROWS: (Cell[] | null)[] = [
  [
    'Reach',
    'USA',
    'PhD',
    'Northbridge University — Department of Computational Science',
    20,
    link('Ada Quillfeather', 'https://cs.northbridge.example.edu/people/quillfeather'),
    'Probabilistic surrogates for imaginary bridges',
    link('Quill Lab', 'https://quill-lab.example.edu/'),
    'CENTRAL: every PhD student in this invented program is funded for 5 years.',
    'Not required (optional)',
    '3 (verified)',
    'No summer intake (Fall only)',
    day('2026-12-31'),
    'Fictional: send letters by Dec 1.',
    'Not started',
  ],
  [
    'Reach',
    'USA',
    'PhD',
    'Front Range Institute of Technology, Colorado — Aerospace Engineering',
    { formula: '228' },
    link('Lin Moraesworth', 'https://aero.frit.example.edu/moraesworth'),
    'Uncertainty in made-up flight models',
    link('Research profile (no separate lab site found)', 'https://scholars.frit.example.edu/lin'),
    'PROFESSOR GRANT (mostly RA): funding tied to invented grants.',
    'Optional',
    '3 (typical — confirm)',
    'Not listed',
    day('2026-12-01'),
    'Same date for everyone.',
    'Not started',
  ],
  null,
  [
    'Reasonable',
    'USA',
    'PhD',
    'Lakeshore State University — Civil Engineering',
    '701–710',
    link('Rosa Ventimiglia', 'https://civil.lakeshore.example.edu/ventimiglia'),
    'Fictional corrosion sensing',
    'Sensing Group',
    'MIXED: RA/TA depends on available pretend funds.',
    'Not confirmed — ask dept',
    'Confirm',
    'Priority Dec 2, 2026; final May 19, 2027',
    day('2027-01-15'),
    'Invented note: rolling after this date.',
    'Not started',
  ],
  [
    'Safety',
    'Germany',
    'MSc',
    'Technische Hochschule Lindenfeld — Informatik',
    '801–850',
    link('Jonas Beispiel', 'https://informatik.th-lindenfeld.example.org/beispiel'),
    'Synthetic data pipelines',
    link('Beispiel Group', 'https://beispiel-group.example.org/'),
    'MOSTLY FUNDED: most offers include an imaginary stipend.',
    'Not accepted or reviewed',
    '0 — not required (verified)',
    'Not listed',
    'Jan 10',
    'No year given on the fictional site.',
    'Preparing',
  ],
  [
    'Safety',
    'USA',
    'PhD',
    'University of Example, Knoxville — Mechanical Engineering',
    '=95',
    link('Omar Placeholder', 'https://me.example.edu/placeholder'),
    'Digital twins of nothing in particular',
    link('Faculty page (lab site linked there)', 'https://me.example.edu/placeholder'),
    'PROFESSOR / DEPT RA–TA: aid comes from the made-up department.',
    'Not required; may be requested',
    'At least 2 (confirm for PhD)',
    'Not listed',
    null,
    'Fall 2027 deadline not found on the fictional page.',
    'Contacting',
  ],
]

export async function writeSyntheticFixture(path: string): Promise<void> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Uni Logbook synthetic fixture'
  const ws = wb.addWorksheet('Applications')
  ws.addRow([...HEADERS])
  ROWS.forEach((cells, i) => {
    const row = ws.getRow(i + 2)
    if (cells) row.values = cells
    row.commit()
  })
  ws.getColumn(13).numFmt = 'yyyy-mm-dd'
  const notes = wb.addWorksheet('Notes')
  notes.addRow(['Synthetic fixture: every row is fictional.'])
  await wb.xlsx.writeFile(path)
}

if (import.meta.main) {
  const dir = join(import.meta.dirname, '..', '..', '..', 'fixtures')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'Application_Tracker_2027.synthetic.xlsx')
  await writeSyntheticFixture(path)
  console.log(`Wrote ${path}`)
}
