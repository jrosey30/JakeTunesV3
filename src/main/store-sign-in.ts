// ════════════════════════════════════════════════════════════════════════
//  Signing in to a store with Google, Apple or Facebook (pure rules)
//
//  Jake, 2026-12-13: "im having trouble signing in through google on qobuz
//  page". Qobuz's sign-in page (www.qobuz.com/signin, read 2026-12-13) offers
//  Google (Google Identity Services, ux_mode "popup"), Apple (AppleID.auth,
//  usePopup) and Facebook (FB.login), and each opens a popup that hands its
//  answer back to the page that opened it (window.opener). The store window
//  sent every page outside qobuz.com to Safari, so the popup opened there and
//  the answer never came back.
//
//  These rules say which pages may open in a small sign-in window of the
//  store's own (same cookie jar, so the sign-in is kept), and where that
//  window may go. Exact host names, https on the usual port, no user:password
//  in the address. A store with no list (Bandcamp) behaves exactly as before.
// ════════════════════════════════════════════════════════════════════════

/**
 * The pages Qobuz's sign-in buttons go to. accounts.youtube.com is Google
 * setting its own sign-in on the way through; staticxx.facebook.com is where
 * Facebook's dialog hands its answer back to the opener.
 */
export const QOBUZ_SIGN_IN_HOSTS: readonly string[] = Object.freeze([
  'accounts.google.com',
  'accounts.youtube.com',
  'appleid.apple.com',
  'www.facebook.com',
  'staticxx.facebook.com',
])

function parse(raw: string): URL | null {
  try { return new URL(String(raw || '').trim()) } catch { return null }
}

const isWebPage = (raw: string): boolean => /^https?:\/\//i.test(String(raw || '').trim())

/** A page on one of these hosts exactly, over https on the usual port. */
export function isSignInUrl(raw: string, hosts: readonly string[]): boolean {
  if (hosts.length === 0) return false
  const u = parse(raw)
  if (!u) return false
  if (u.protocol !== 'https:') return false
  if (u.port !== '') return false
  if (u.username !== '' || u.password !== '') return false
  return hosts.includes(u.hostname.toLowerCase())
}

export type PopupDecision = 'sign-in-window' | 'load-here' | 'external' | 'refuse'

/** A window.open from the store's page. */
export function storePopup(url: string, allowNav: (u: string) => boolean, hosts: readonly string[]): PopupDecision {
  if (isSignInUrl(url, hosts)) return 'sign-in-window'
  if (allowNav(url)) return 'load-here'
  return isWebPage(url) ? 'external' : 'refuse'
}

export type NavDecision = 'allow' | 'external' | 'refuse'

/** The store's own window going to another page (a link, a form, a sign-in redirect). */
export function storeNavigation(url: string, allowNav: (u: string) => boolean, hosts: readonly string[]): NavDecision {
  if (allowNav(url) || isSignInUrl(url, hosts)) return 'allow'
  return isWebPage(url) ? 'external' : 'refuse'
}

export type SignInWindowDecision = 'stay' | 'back-to-store' | 'external' | 'refuse'

/** The sign-in window going to another page, or opening one. */
export function signInWindowNavigation(url: string, allowNav: (u: string) => boolean, hosts: readonly string[]): SignInWindowDecision {
  if (isSignInUrl(url, hosts)) return 'stay'
  if (allowNav(url)) return 'back-to-store'
  return isWebPage(url) ? 'external' : 'refuse'
}
