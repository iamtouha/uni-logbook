// Eligibility check: a test_requirement field value compared with the test
// scores in my_profile. Web-safe and pure. Nothing test-specific is built in:
// tests and bands are matched by name as the user typed them.
import type { TestRequirementValue } from './schemas.ts'

export type EligibilityResult = 'meets' | 'fails' | 'manual'

export type Eligibility = {
  result: EligibilityResult
  /** The requirement's test name. */
  test: string
  /** Why it fails, or what is missing to decide; empty when it meets. */
  reasons: string[]
}

export type ScoreLike = {
  test: string
  overall?: number | null
  bands?: Record<string, number> | null
  takenOn?: string | null
  expiresOn?: string | null
}

export const ELIGIBILITY_LABELS: Record<EligibilityResult, string> = {
  meets: 'Meets',
  fails: 'Doesn’t meet',
  manual: 'Check manually',
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Same name, or one is the start of the other ("W" ~ "Writing", "IELTS" ~ "IELTS Academic"). */
function nameMatch(a: string, b: string): 'exact' | 'prefix' | null {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return null
  if (x === y) return 'exact'
  return x.startsWith(y) || y.startsWith(x) ? 'prefix' : null
}

function band(
  bands: Record<string, number>,
  key: string,
): { name: string; value: number } | undefined {
  const entries = Object.entries(bands)
  const exact = entries.find(([n]) => nameMatch(n, key) === 'exact')
  const hit = exact ?? entries.find(([n]) => nameMatch(n, key) === 'prefix')
  return hit ? { name: hit[0], value: hit[1] } : undefined
}

/** 6 → "6.0" for band-style scores; larger or fractional numbers as they are. */
export function formatScore(n: number): string {
  return Number.isInteger(n) && n < 10 ? n.toFixed(1) : String(n)
}

type Context = {
  /** Local date of the program's earliest upcoming deadline, if any. */
  deadline: string | null
  /** Today in the home zone (used for expiry when there is no deadline). */
  today: string
}

function checkScore(req: TestRequirementValue, score: ScoreLike, c: Context) {
  const fails: string[] = []
  const missing: string[] = []
  const bands = score.bands ?? {}

  if (req.overall != null) {
    if (score.overall == null) missing.push(`No overall ${score.test} score in your profile`)
    else if (score.overall < req.overall)
      fails.push(`Overall ${formatScore(score.overall)} is below ${formatScore(req.overall)}`)
  }
  if (req.min_band != null) {
    const entries = Object.entries(bands)
    if (entries.length === 0) missing.push('No band scores in your profile')
    for (const [name, v] of entries) {
      if (v < req.min_band)
        fails.push(`${name} ${formatScore(v)} is below the minimum ${formatScore(req.min_band)}`)
    }
  }
  for (const [key, min] of Object.entries(req.bands ?? {})) {
    const b = band(bands, key)
    if (!b) missing.push(`No ${key} score in your profile`)
    else if (b.value < min)
      fails.push(`${b.name} ${formatScore(b.value)} is below ${formatScore(min)}`)
  }
  if (score.expiresOn) {
    if (c.deadline && score.expiresOn < c.deadline)
      fails.push(`Score expires ${score.expiresOn}, before the deadline (${c.deadline})`)
    else if (!c.deadline && score.expiresOn < c.today)
      fails.push(`Score expired on ${score.expiresOn}`)
  }
  const result: EligibilityResult = fails.length ? 'fails' : missing.length ? 'manual' : 'meets'
  return { result, reasons: [...fails, ...missing] }
}

const RANK: Record<EligibilityResult, number> = { meets: 0, manual: 1, fails: 2 }

/**
 * Compares a test requirement with my scores for that test. With several
 * scores for the same test (e.g. two sittings), the best outcome counts.
 */
export function checkEligibility(
  req: TestRequirementValue,
  scores: ScoreLike[],
  c: Context,
): Eligibility {
  const exact = scores.filter((s) => nameMatch(s.test, req.test) === 'exact')
  const candidates = exact.length
    ? exact
    : scores.filter((s) => nameMatch(s.test, req.test) === 'prefix')
  if (candidates.length === 0) {
    return {
      result: 'manual',
      test: req.test,
      reasons: [`No ${req.test} score in your profile`],
    }
  }
  const best = candidates
    .map((s) => checkScore(req, s, c))
    .sort((a, b) => RANK[a.result] - RANK[b.result])[0]!
  return { result: best.result, test: req.test, reasons: best.reasons }
}
