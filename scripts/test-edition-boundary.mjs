// Compatibility notice for the former source-slicing test command.
console.error('This check moved to the Electron suite. Use TWILIGHT_E2E_ONLY=editions with TWILIGHT_E2E pointing to a fresh test folder in each build. No tests ran here.')
process.exitCode = 1
