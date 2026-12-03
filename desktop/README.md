# Premium Calculator Desktop

Tauri 2 shell for the calculator. The app works as a guest without a network
connection for calculations. Account sign-in, cloud history, purchasing, and
the live status page are not implemented in this desktop guest build.

From the repository root on Windows:

- Frontend check: `pnpm --filter premium-calculator-desktop build`
- Windows executable without a dev server: `pnpm --filter premium-calculator-desktop tauri build --debug --no-bundle`

The native build needs the Tauri Windows prerequisites, including Rust,
Microsoft C++ Build Tools and WebView2.

The optional `VITE_API_BASE` is a public build-time origin for future desktop
API integration, not a credential. It is not required for guest mode. If testing
future API integration against the production host, use
`VITE_API_BASE=https://calculatorai.click`. Any other host must have an explicit
security and CSP review before it is allowed. Do not put secrets in Vite
environment variables: these are bundled into the app.
