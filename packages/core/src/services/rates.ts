// Exchange rates from currency-api (github.com/fawazahmed0/exchange-api): free,
// no key, updated daily, covers 200+ currencies. Fetched only when I ask
// (Update Rates); only the home currency code is sent. Nothing is saved here:
// the result goes into the settings sheet, and saving goes through
// updateSpendingSettings like a typed rate.
import { z } from 'zod'
import type { FetchedRates } from '../shared/model.ts'
import { FetchRatesInput, IsoDate } from '../shared/schemas.ts'
import { CoreError } from './context.ts'

/** The same data on two hosts; the second is tried when the first fails. */
export const RATE_SOURCES = [
  (home: string) =>
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${home}.json`,
  (home: string) => `https://latest.currency-api.pages.dev/v1/currencies/${home}.json`,
]

const TIMEOUT_MS = 10_000

export type FetchFn = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

const Body = z.looseObject({ date: IsoDate })
const PerHome = z.record(z.string(), z.number())

/** `{ date, <home>: { <code>: units of code per one home unit } }`, codes in lower case. */
function parse(body: unknown, home: string): { date: string; perHome: Record<string, number> } {
  const b = Body.parse(body)
  return { date: b.date, perHome: PerHome.parse(b[home]) }
}

/** Latest rates for `currencies` against `homeCurrency`, as home units per one unit. */
export async function fetchExchangeRates(
  raw: unknown,
  fetchFn: FetchFn = fetch,
): Promise<FetchedRates> {
  const input = FetchRatesInput.parse(raw)
  const home = input.homeCurrency.toLowerCase()
  let data: ReturnType<typeof parse> | null = null
  for (const url of RATE_SOURCES.map((s) => s(home))) {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (!res.ok) continue
      data = parse(await res.json(), home)
      break
    } catch {
      // Network error, timeout or an unexpected body: try the next host.
    }
  }
  if (!data) {
    throw new CoreError(
      `Couldn't get rates for ${input.homeCurrency}. Check your connection, or type the rates in.`,
    )
  }
  const rates: FetchedRates['rates'] = []
  const missing: string[] = []
  for (const currency of [...new Set(input.currencies)].sort()) {
    if (currency === input.homeCurrency) continue
    const perHome = data.perHome[currency.toLowerCase()]
    if (perHome && perHome > 0 && Number.isFinite(perHome)) {
      rates.push({
        currency,
        rate: Number((1 / perHome).toPrecision(6)),
        asOf: data.date,
        source: 'online',
      })
    } else missing.push(currency)
  }
  return { asOf: data.date, rates, missing }
}
