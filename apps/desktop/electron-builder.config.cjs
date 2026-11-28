// electron-builder.yml holds the packaging config; this wrapper only picks the macOS
// signing identity. Without a Developer ID certificate (CSC_LINK / CSC_NAME) the app is
// ad-hoc signed ("-"). A completely unsigned build keeps only Electron's linker signature,
// which does not seal the bundle, so Gatekeeper reports a downloaded copy as "damaged"
// and offers no way to open it. An ad-hoc signed copy can be opened from
// System Settings → Privacy & Security → Open Anyway.
const developerId = Boolean(process.env.CSC_LINK || process.env.CSC_NAME)

module.exports = {
  extends: './electron-builder.yml',
  ...(developerId ? {} : { mac: { identity: '-' } }),
}
