import { describe, expect, it } from 'vitest'
import { nextOccurrence, todayIn } from '../dates.ts'
import type { FieldType } from '../enums.ts'
import {
  fieldTags,
  formatFieldValue,
  parseFieldValue,
  sameValue,
  type FieldDefLike,
} from './fields.ts'
import { parseRankMin } from './ranking.ts'
import { FieldDefinitionInput, ProgramCreate, TemplateItems } from './schemas.ts'

const def = (type: FieldType, extra: Partial<FieldDefLike> = {}): FieldDefLike => ({
  key: 'f',
  label: 'F',
  type,
  ...extra,
})
const tier = def('select', {
  key: 'tier',
  options: [
    { value: 'high', label: 'High' },
    { value: 'medium', label: 'Medium' },
  ],
  showAsTag: true,
})

describe('field values: one valid and one invalid example per type', () => {
  const cases: [FieldDefLike, unknown, unknown][] = [
    [def('text'), 'hello', 42],
    [def('long_text'), 'a\nb', ['x']],
    [def('number'), 3.5, '3.5'],
    [def('boolean'), true, 'yes'],
    [def('date'), '2026-12-15', '15/12/2026'],
    [def('url'), 'https://example.org/apply', 'ftp://example.org'],
    [tier, 'high', 'very-high'],
    [{ ...tier, type: 'multi_select' }, ['high', 'medium'], ['high', 'high']],
    [def('count'), 3, -1],
    [def('money'), { amount: 90, currency: 'usd' }, { amount: 90, currency: 'US Dollars' }],
    [
      def('test_requirement'),
      { test: 'IELTS', overall: 6.5, min_band: 6, bands: { W: 6 } },
      { overall: 6.5 },
    ],
    [def('document'), { requirement: 'required', details: '2 pages' }, { requirement: 'maybe' }],
    [def('policy'), 'not_required', 'no'],
  ]
  for (const [d, good, bad] of cases) {
    it(d.type, () => {
      expect(parseFieldValue(d, good)).toMatchObject({ ok: true })
      expect(parseFieldValue(d, bad)).toMatchObject({ ok: false })
      expect(parseFieldValue(d, null)).toEqual({ ok: true, value: null })
    })
  }

  it('normalises currency codes to upper case', () => {
    expect(parseFieldValue(def('money'), { amount: 90, currency: 'usd' })).toEqual({
      ok: true,
      value: { amount: 90, currency: 'USD' },
    })
  })
})

describe('tags', () => {
  it('renders show_as_tag select values as key:value', () => {
    expect(fieldTags(tier, 'high')).toEqual(['tier:high'])
    expect(fieldTags({ ...tier, type: 'multi_select' }, ['high', 'medium'])).toEqual([
      'tier:high',
      'tier:medium',
    ])
    expect(fieldTags(def('boolean', { key: 'funded', showAsTag: true }), false)).toEqual([
      'funded:no',
    ])
    expect(fieldTags(def('policy', { key: 'gre', showAsTag: true }), 'not_required')).toEqual([
      'gre:not_required',
    ])
  })

  it('gives no tag when the flag is off, the value is empty or the type is structured', () => {
    expect(fieldTags({ ...tier, showAsTag: false }, 'high')).toEqual([])
    expect(fieldTags(tier, null)).toEqual([])
    expect(fieldTags(def('money', { showAsTag: true }), { amount: 1, currency: 'USD' })).toEqual([])
  })

  it('only allows show_as_tag on taggable types', () => {
    const base = { key: 'fee', label: 'Fee', type: 'money' as const, showAsTag: true }
    expect(FieldDefinitionInput.safeParse(base).success).toBe(false)
    expect(FieldDefinitionInput.safeParse({ ...base, showAsTag: false }).success).toBe(true)
  })

  it('requires options for select fields', () => {
    expect(FieldDefinitionInput.safeParse({ key: 't', label: 'T', type: 'select' }).success).toBe(
      false,
    )
  })
})

describe('formatting', () => {
  it('formats structured values for tables', () => {
    expect(formatFieldValue(def('money'), { amount: 1200, currency: 'EUR' })).toBe('EUR 1,200')
    expect(
      formatFieldValue(def('test_requirement'), { test: 'IELTS', overall: 7, min_band: 6.5 }),
    ).toBe('IELTS · overall 7 · no band below 6.5')
    expect(formatFieldValue(tier, 'medium')).toBe('Medium')
    expect(formatFieldValue(def('policy'), 'not_required')).toBe('Not required')
  })

  it('compares JSON values regardless of key order', () => {
    expect(sameValue({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
  })
})

describe('parseRankMin', () => {
  it.each([
    ['20', 20],
    ['=228', 228],
    ['701–710', 701],
    ['701-710', 701],
    ['1,001–1,200', 1001],
    ['T45', 45],
    ['#12', 12],
    ['Unranked', null],
  ])('%s → %s', (text, expected) => {
    expect(parseRankMin(text)).toBe(expected)
  })
})

describe('dates', () => {
  it('finds the next occurrence of a month/day on or after today', () => {
    expect(nextOccurrence(12, 15, '2026-11-28')).toBe('2026-12-15')
    expect(nextOccurrence(1, 15, '2026-11-28')).toBe('2027-01-15')
    expect(nextOccurrence(11, 28, '2026-11-28')).toBe('2026-11-28')
    expect(nextOccurrence(2, 30, '2027-01-01')).toBe('2027-02-28')
    expect(nextOccurrence(2, 29, '2027-03-01')).toBe('2028-02-29')
  })

  it("gives today's date in a time zone", () => {
    const at = () => new Date('2026-11-28T20:30:00Z')
    expect(todayIn('Asia/Dhaka', at)).toBe('2026-11-29')
    expect(todayIn('America/Denver', at)).toBe('2026-11-28')
  })
})

describe('input schemas', () => {
  it('rejects unknown keys and non-http links on programs', () => {
    expect(ProgramCreate.safeParse({ university: 'U', programName: 'P', tier: 'x' }).success).toBe(
      false,
    )
    expect(
      ProgramCreate.safeParse({ university: 'U', programName: 'P', portalUrl: 'javascript:x' })
        .success,
    ).toBe(false)
  })

  it('rejects a template listing a field twice or a bad time zone', () => {
    expect(TemplateItems.safeParse({ fields: [{ key: 'a' }, { key: 'a' }] }).success).toBe(false)
    expect(
      TemplateItems.safeParse({
        fields: [],
        dates: [{ kind: 'final_deadline', month: 12, day: 15, timezone: 'Mars/Base' }],
      }).success,
    ).toBe(false)
  })
})
