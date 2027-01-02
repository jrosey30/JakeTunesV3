/**
 * What opens over the page in the Bandcamp and Qobuz windows. The store's page is a
 * native view and draws ABOVE everything of ours ("options for everything appear
 * behind bandcamp always"), so it is hidden while any of these is in the document.
 * A new menu, popover or drawer that can reach the page belongs here.
 */
export const STORE_OVERLAYS = [
  '.context-menu', '.confirm-overlay', '.activity-sheet-overlay', '[class*="-overlay"]', '[class*="modal"]',
  '.dlp-panel', '.queue-panel', '.mm-drawer', '.search-panel', '.airplay-menu', '.update-choices-panel', '.cynthia-popover',
].join(', ')
