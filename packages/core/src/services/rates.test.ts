// Fetched exchange rates and currency conversion.
import { expect, it } from 'vitest'
import { convertAmount, DEFAULT_SPENDING_SETTINGS } from '../shared/spending.ts'
import { fetchExchangeRates, type FetchFn } from './rates.ts'

const settings = {
  ...DEFAULT_SPENDING_SETTINGS,
  homeCurrency: 'BDT',
  rates: [
    { currency: 'EUR', rate: 130, asOf: '2026-11-20' },
    { currency: 'USD', rate: 120, asOf: '2026-11-28' },
  ],
}

it('converts through the home currency and never guesses a missing rate', () => {
  expect(convertAmount(90, 'USD', 'BDT', settings)).toMatchObject({ result: 10800, rate: 120 })
  expect(convertAmount(130, 'EUR', 'USD', settings)).toMatchObject({
    result: 140.83,
    asOf: '2026-11-20',
  })
  expect(convertAmount(10, 'GBP', 'BDT', settings)).toBeNull()
})

it('falls back to the second host and inverts rates to home units per unit', async () => {
  const urls: string[] = []
  const fetchFn: FetchFn = (url) => {
    urls.push(url)
    if (urls.length === 1) return Promise.reject(new Error('offline'))
    return Promise.resolve(
      Response.json({ date: '2026-11-28', bdt: { usd: 0.008, eur: 0.0075, bdt: 1 } }),
    )
  }
  const r = await fetchExchangeRates(
    { homeCurrency: 'BDT', currencies: ['USD', 'EUR', 'XYZ', 'BDT'] },
    fetchFn,
  )
  expect(urls).toHaveLength(2)
  expect(urls[1]).toContain('/currencies/bdt.json')
  expect(r).toEqual({
    asOf: '2026-11-28',
    rates: [
      { currency: 'EUR', rate: 133.333, asOf: '2026-11-28', source: 'online' },
      { currency: 'USD', rate: 125, asOf: '2026-11-28', source: 'online' },
    ],
    missing: ['XYZ'],
  })
})
