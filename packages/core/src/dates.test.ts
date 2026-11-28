import { describe, expect, it } from 'vitest'
import { countdown, eventMoment, nextDeadline, zonedInstant } from './dates.ts'

describe('zoned date events', () => {
  it('converts a deadline to the home zone (default 23:59)', () => {
    const m = eventMoment(
      { kind: 'final_deadline', date: '2026-12-01', time: null, timezone: 'America/Denver' },
      'Asia/Dhaka',
    )
    expect(m.local).toMatchObject({ date: '2026-12-01', time: '23:59', zone: 'MST' })
    expect(m.home).toMatchObject({ date: '2026-12-02', time: '12:59' })
    expect(m.instant).toBe('2026-12-02T06:59:00.000Z')
  })

  it('counts calendar days across a DST change', () => {
    // Europe/London springs forward on 28 Mar 2027: only 47 hours pass.
    const now = zonedInstant('2027-03-27', '12:00', 'Europe/London')
    const target = zonedInstant('2027-03-29', '12:00', 'Europe/London')
    expect((target.getTime() - now.getTime()) / 3_600_000).toBe(47)
    expect(countdown(target, now, 'Europe/London')).toEqual({
      days: 2,
      hours: 0,
      minutes: 0,
      overdue: false,
    })
  })

  it('picks the earliest upcoming *_deadline by instant, not by date', () => {
    const events = [
      { id: 'past', kind: 'final_deadline', date: '2026-11-20', time: null, timezone: 'UTC' },
      { id: 'opens', kind: 'application_opens', date: '2026-11-30', time: null, timezone: 'UTC' },
      // Dec 1 23:59 Los Angeles = Dec 2 07:59 UTC…
      {
        id: 'la',
        kind: 'final_deadline',
        date: '2026-12-01',
        time: null,
        timezone: 'America/Los_Angeles',
      },
      // …is later than Dec 2 10:00 Tokyo = Dec 2 01:00 UTC.
      {
        id: 'tokyo',
        kind: 'funding_deadline',
        date: '2026-12-02',
        time: '10:00',
        timezone: 'Asia/Tokyo',
      },
    ]
    const now = new Date('2026-11-28T04:00:00Z')
    expect(nextDeadline(events, now, 'Asia/Dhaka')?.id).toBe('tokyo')
    expect(nextDeadline(events.slice(0, 2), now, 'Asia/Dhaka')).toBeNull()
  })
})
