import { expect, it } from 'vitest'
import { checkEligibility } from './eligibility.ts'

const ielts = {
  test: 'IELTS',
  overall: 7.0,
  bands: { Listening: 7.5, Reading: 8.0, Writing: 6.0, Speaking: 7.0 },
  expiresOn: '2027-06-01',
}
const c = { deadline: '2026-12-15', today: '2026-11-28' }

it('flags "no band below 7.0" against a 6.0 writing band', () => {
  const r = checkEligibility({ test: 'IELTS', overall: 6.5, min_band: 7.0 }, [ielts], c)
  expect(r.result).toBe('fails')
  expect(r.reasons).toEqual(['Writing 6.0 is below the minimum 7.0'])
})

it('meets overall and per-band minimums, matching short band names', () => {
  const r = checkEligibility({ test: 'ielts', overall: 6.5, bands: { W: 6.0 } }, [ielts], c)
  expect(r).toEqual({ result: 'meets', test: 'ielts', reasons: [] })
})

it('fails a score that expires before the deadline', () => {
  const r = checkEligibility({ test: 'IELTS', overall: 6.5 }, [ielts], {
    ...c,
    deadline: '2027-07-01',
  })
  expect(r.result).toBe('fails')
  expect(r.reasons[0]).toMatch(/expires 2027-06-01, before the deadline/)
})

it('asks for a manual check without a score or band to compare', () => {
  expect(checkEligibility({ test: 'TOEFL', overall: 90 }, [ielts], c).result).toBe('manual')
  const noBands = checkEligibility(
    { test: 'IELTS', min_band: 6.0 },
    [{ test: 'IELTS', overall: 7 }],
    c,
  )
  expect(noBands.result).toBe('manual')
})
