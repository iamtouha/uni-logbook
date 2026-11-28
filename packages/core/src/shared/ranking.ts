/**
 * Lower bound of a published rank: "20" → 20, "=228" → 228, "701–710" → 701,
 * "1,001-1,200" → 1001, "T45" → 45, "#12" → 12. Returns null when there is no number.
 */
export function parseRankMin(rankText: string): number | null {
  const m = /\d[\d,]*/.exec(rankText.replace(/\s+/g, ''))
  if (!m) return null
  const n = Number(m[0].replace(/,/g, ''))
  return Number.isSafeInteger(n) && n > 0 ? n : null
}
