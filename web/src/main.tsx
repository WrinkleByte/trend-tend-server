// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import { currentLanguage, loadLanguage } from './i18n/index.ts'

const queryClient = new QueryClient()

// A page opened before the server was updated asks for the old version's
// files, which are gone (nginx answers 404). Reload once to get the current
// version. The flag holds the version that already reloaded (this file's
// hashed name), so each version gets one try and a file missing for another
// reason can't loop: the error then shows as usual.
const RELOADED = 'wb-reloaded-for-update'
const THIS_BUILD = import.meta.url
function reloadForUpdate(): boolean {
  if (sessionStorage.getItem(RELOADED) === THIS_BUILD) return false
  sessionStorage.setItem(RELOADED, THIS_BUILD)
  window.location.reload()
  return true
}
window.addEventListener('vite:preloadError', (event) => {
  if (reloadForUpdate()) event.preventDefault()
})

async function bootstrap() {
  // Screen readers and the browser's own spell-check and hyphenation follow this.
  document.documentElement.lang = currentLanguage()
  // The language's translations first, then the app: text some modules build
  // when they load (menus, labels) must find them. Only main.tsx's imports above
  // load before this, and none of them show text.
  await loadLanguage()
  const [{ default: App }, { migrateLegacyDatabase }, { restoreSession }] = await Promise.all([
    import('./App.tsx'),
    import('./db/migrateLegacyDatabase'),
    import('./api/client'),
  ])
  // Must complete before any component can query the renamed `db` — see
  // migrateLegacyDatabase.ts for why this can't just run lazily.
  await migrateLegacyDatabase()
  // Turn the HttpOnly refresh cookie back into an in-memory session before
  // the first render, so protected pages don't flash the login screen.
  await restoreSession()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
}

bootstrap().catch((error: unknown) => {
  // Loading the app itself failed: most likely the same stale-version case.
  if (!reloadForUpdate()) throw error
})
