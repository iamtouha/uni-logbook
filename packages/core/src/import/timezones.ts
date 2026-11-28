// Time zone guesses for imported dates. A spreadsheet deadline rarely says
// which zone it is in, so the importer guesses from the place named in the
// row and marks the event timezone_assumed = true. This is plain geography
// (where a country, state or city is), not a rule about any program.
// Web-safe: no Node imports.

export type TimezoneGuess = {
  timezone: string
  /** region: a state/province/city was found; country: one-zone country; country_multi: a country with several zones. */
  basis: 'region' | 'country' | 'country_multi'
}

const US = 'united states'
const CA = 'canada'
const AU = 'australia'

/** Country name (lower case) → its main IANA zone. */
const COUNTRY_TZ: Record<string, string> = {
  [US]: 'America/New_York',
  [CA]: 'America/Toronto',
  [AU]: 'Australia/Sydney',
  'united kingdom': 'Europe/London',
  ireland: 'Europe/Dublin',
  germany: 'Europe/Berlin',
  france: 'Europe/Paris',
  netherlands: 'Europe/Amsterdam',
  belgium: 'Europe/Brussels',
  luxembourg: 'Europe/Luxembourg',
  switzerland: 'Europe/Zurich',
  austria: 'Europe/Vienna',
  italy: 'Europe/Rome',
  spain: 'Europe/Madrid',
  portugal: 'Europe/Lisbon',
  sweden: 'Europe/Stockholm',
  norway: 'Europe/Oslo',
  denmark: 'Europe/Copenhagen',
  finland: 'Europe/Helsinki',
  iceland: 'Atlantic/Reykjavik',
  estonia: 'Europe/Tallinn',
  latvia: 'Europe/Riga',
  lithuania: 'Europe/Vilnius',
  poland: 'Europe/Warsaw',
  czechia: 'Europe/Prague',
  slovakia: 'Europe/Bratislava',
  hungary: 'Europe/Budapest',
  slovenia: 'Europe/Ljubljana',
  croatia: 'Europe/Zagreb',
  romania: 'Europe/Bucharest',
  bulgaria: 'Europe/Sofia',
  greece: 'Europe/Athens',
  cyprus: 'Asia/Nicosia',
  turkey: 'Europe/Istanbul',
  russia: 'Europe/Moscow',
  ukraine: 'Europe/Kyiv',
  israel: 'Asia/Jerusalem',
  'united arab emirates': 'Asia/Dubai',
  'saudi arabia': 'Asia/Riyadh',
  qatar: 'Asia/Qatar',
  iran: 'Asia/Tehran',
  india: 'Asia/Kolkata',
  pakistan: 'Asia/Karachi',
  bangladesh: 'Asia/Dhaka',
  nepal: 'Asia/Kathmandu',
  'sri lanka': 'Asia/Colombo',
  china: 'Asia/Shanghai',
  'hong kong': 'Asia/Hong_Kong',
  macau: 'Asia/Macau',
  taiwan: 'Asia/Taipei',
  japan: 'Asia/Tokyo',
  'south korea': 'Asia/Seoul',
  singapore: 'Asia/Singapore',
  malaysia: 'Asia/Kuala_Lumpur',
  thailand: 'Asia/Bangkok',
  vietnam: 'Asia/Ho_Chi_Minh',
  indonesia: 'Asia/Jakarta',
  philippines: 'Asia/Manila',
  'new zealand': 'Pacific/Auckland',
  mexico: 'America/Mexico_City',
  brazil: 'America/Sao_Paulo',
  argentina: 'America/Argentina/Buenos_Aires',
  chile: 'America/Santiago',
  colombia: 'America/Bogota',
  peru: 'America/Lima',
  'south africa': 'Africa/Johannesburg',
  egypt: 'Africa/Cairo',
  nigeria: 'Africa/Lagos',
  ghana: 'Africa/Accra',
  kenya: 'Africa/Nairobi',
  ethiopia: 'Africa/Addis_Ababa',
  morocco: 'Africa/Casablanca',
}

const COUNTRY_ALIASES: Record<string, string> = {
  usa: US,
  us: US,
  'u s': US,
  'u s a': US,
  america: US,
  'united states of america': US,
  uk: 'united kingdom',
  'u k': 'united kingdom',
  'great britain': 'united kingdom',
  britain: 'united kingdom',
  england: 'united kingdom',
  scotland: 'united kingdom',
  wales: 'united kingdom',
  'northern ireland': 'united kingdom',
  'the netherlands': 'netherlands',
  holland: 'netherlands',
  'czech republic': 'czechia',
  türkiye: 'turkey',
  turkiye: 'turkey',
  uae: 'united arab emirates',
  korea: 'south korea',
  'republic of korea': 'south korea',
  prc: 'china',
  "people's republic of china": 'china',
  'hong kong sar': 'hong kong',
}

/** Countries spanning several zones: a region match is needed for a sure guess. */
const MULTI_ZONE = new Set([US, CA, AU, 'russia', 'brazil', 'mexico', 'indonesia'])

/**
 * Cities, states and provinces (lower case) → zone, per country. Cities are
 * tried before states (so "Tennessee, Knoxville" and "Washington University
 * in St. Louis" resolve by city); within each group longer names go first.
 */
const CITY_TZ: Record<string, Record<string, string>> = {
  [US]: {
    knoxville: 'America/New_York',
    houston: 'America/Chicago',
    dallas: 'America/Chicago',
    austin: 'America/Chicago',
    amherst: 'America/New_York',
    boulder: 'America/Denver',
    detroit: 'America/Detroit',
    chicago: 'America/Chicago',
    pittsburgh: 'America/New_York',
    philadelphia: 'America/New_York',
    boston: 'America/New_York',
    'los angeles': 'America/Los_Angeles',
    'san diego': 'America/Los_Angeles',
    'san francisco': 'America/Los_Angeles',
    berkeley: 'America/Los_Angeles',
    stanford: 'America/Los_Angeles',
    seattle: 'America/Los_Angeles',
    'st. louis': 'America/Chicago',
    'st louis': 'America/Chicago',
    atlanta: 'America/New_York',
    'washington, d.c.': 'America/New_York',
    'washington dc': 'America/New_York',
    'district of columbia': 'America/New_York',
  },
  [CA]: {
    toronto: 'America/Toronto',
    waterloo: 'America/Toronto',
    ottawa: 'America/Toronto',
    montreal: 'America/Toronto',
    montréal: 'America/Toronto',
    vancouver: 'America/Vancouver',
    calgary: 'America/Edmonton',
    edmonton: 'America/Edmonton',
    winnipeg: 'America/Winnipeg',
    halifax: 'America/Halifax',
  },
  [AU]: {
    sydney: 'Australia/Sydney',
    canberra: 'Australia/Sydney',
    melbourne: 'Australia/Melbourne',
    brisbane: 'Australia/Brisbane',
    adelaide: 'Australia/Adelaide',
    perth: 'Australia/Perth',
  },
}

const REGION_TZ: Record<string, Record<string, string>> = {
  [US]: {
    alabama: 'America/Chicago',
    alaska: 'America/Anchorage',
    arizona: 'America/Phoenix',
    arkansas: 'America/Chicago',
    california: 'America/Los_Angeles',
    colorado: 'America/Denver',
    connecticut: 'America/New_York',
    delaware: 'America/New_York',
    florida: 'America/New_York',
    georgia: 'America/New_York',
    hawaii: 'Pacific/Honolulu',
    idaho: 'America/Boise',
    illinois: 'America/Chicago',
    indiana: 'America/Indiana/Indianapolis',
    iowa: 'America/Chicago',
    kansas: 'America/Chicago',
    kentucky: 'America/New_York',
    louisiana: 'America/Chicago',
    maine: 'America/New_York',
    maryland: 'America/New_York',
    massachusetts: 'America/New_York',
    michigan: 'America/Detroit',
    minnesota: 'America/Chicago',
    mississippi: 'America/Chicago',
    missouri: 'America/Chicago',
    montana: 'America/Denver',
    nebraska: 'America/Chicago',
    nevada: 'America/Los_Angeles',
    'new hampshire': 'America/New_York',
    'new jersey': 'America/New_York',
    'new mexico': 'America/Denver',
    'new york': 'America/New_York',
    'north carolina': 'America/New_York',
    'north dakota': 'America/Chicago',
    ohio: 'America/New_York',
    oklahoma: 'America/Chicago',
    oregon: 'America/Los_Angeles',
    pennsylvania: 'America/New_York',
    'rhode island': 'America/New_York',
    'south carolina': 'America/New_York',
    'south dakota': 'America/Chicago',
    tennessee: 'America/Chicago',
    texas: 'America/Chicago',
    utah: 'America/Denver',
    vermont: 'America/New_York',
    virginia: 'America/New_York',
    washington: 'America/Los_Angeles',
    'west virginia': 'America/New_York',
    wisconsin: 'America/Chicago',
    wyoming: 'America/Denver',
  },
  [CA]: {
    ontario: 'America/Toronto',
    quebec: 'America/Toronto',
    québec: 'America/Toronto',
    'british columbia': 'America/Vancouver',
    alberta: 'America/Edmonton',
    manitoba: 'America/Winnipeg',
    saskatchewan: 'America/Regina',
    'nova scotia': 'America/Halifax',
    'new brunswick': 'America/Moncton',
    newfoundland: 'America/St_Johns',
    'prince edward island': 'America/Halifax',
  },
  [AU]: {
    'new south wales': 'Australia/Sydney',
    victoria: 'Australia/Melbourne',
    queensland: 'Australia/Brisbane',
    'south australia': 'Australia/Adelaide',
    'western australia': 'Australia/Perth',
    tasmania: 'Australia/Hobart',
    'northern territory': 'Australia/Darwin',
  },
}

function normalizeCountry(country: string): string {
  const c = country.toLowerCase().replace(/\./g, ' ').replace(/\s+/g, ' ').trim()
  return COUNTRY_ALIASES[c] ?? c
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Guesses the IANA zone of a place from its country and any free text that
 * may name a state, province or city (university name, city column).
 * Returns null when the country is unknown.
 */
export function guessTimezone(
  country: string | null | undefined,
  placeText: (string | null | undefined)[] = [],
): TimezoneGuess | null {
  if (!country?.trim()) return null
  const key = normalizeCountry(country)
  const text = placeText.filter(Boolean).join(' ').toLowerCase()
  for (const table of [CITY_TZ[key], REGION_TZ[key]]) {
    if (!table || !text) continue
    const names = Object.keys(table).sort((a, b) => b.length - a.length)
    for (const name of names) {
      if (new RegExp(`(^|[^\\p{L}])${escapeRegExp(name)}($|[^\\p{L}])`, 'u').test(text)) {
        return { timezone: table[name]!, basis: 'region' }
      }
    }
  }
  const tz = COUNTRY_TZ[key]
  if (!tz) return null
  return { timezone: tz, basis: MULTI_ZONE.has(key) ? 'country_multi' : 'country' }
}
