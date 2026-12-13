/**
 * Open the Qobuz window on a search (2026-12-13). Everything that used to send
 * Jake to the Record Shop's Search tab (a refused save's "Choose another…",
 * the Listening List's Find, Search's last row) opens Qobuz on the same words
 * instead. The store's search page takes words in its address
 * (common/qobuz-page.ts qobuzSearchUrl); the window opens it now, or at its
 * first showing.
 */
import { qobuzSearchUrl } from '../../../common/qobuz-page.ts'

export function openQobuzSearch(words: string, dispatch: (a: { type: 'SET_VIEW'; view: 'qobuz' }) => void): void {
  void window.electronAPI.qobuzOpenUrl?.(qobuzSearchUrl(words))
  dispatch({ type: 'SET_VIEW', view: 'qobuz' })
}
