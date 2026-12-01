/** True in a browser served by the self-hosted server (apps/server), false in the Electron app. */
export const isWeb = window.api.host === 'web'

/** The live calendar's subscription URL on the self-hosted server. */
export const calendarFeedUrl = () => new URL('/calendar.ics', window.location.href).href
