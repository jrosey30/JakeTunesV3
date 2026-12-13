/**
 * Signing in to a store with Google, Apple or Facebook (Jake, 2026-12-13:
 * "im having trouble signing in through google on qobuz page").
 *
 * Qobuz's sign-in page (www.qobuz.com/signin, checked 2026-12-13) offers all
 * three, each as a popup that reports back to the page that opened it. The
 * store window sent every page outside qobuz.com to Safari, so the popup
 * opened there and the answer never came back. These are the rules for which
 * pages may open as a sign-in window instead, and where that window may go.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  QOBUZ_SIGN_IN_HOSTS,
  isSignInUrl,
  storeNavigation,
  storePopup,
  signInWindowNavigation,
} from '../store-sign-in.ts'
import { isAllowedQobuzNavUrl, isAllowedBandcampNavUrl } from '../url-safety.ts'

const Q = QOBUZ_SIGN_IN_HOSTS
const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&ux_mode=popup'
const APPLE = 'https://appleid.apple.com/auth/authorize?client_id=com.qobuz.website&response_mode=web_message'
const FACEBOOK = 'https://www.facebook.com/v22.0/dialog/oauth?app_id=103352876679'

describe('which pages are a sign-in page', () => {
  it('Qobuz: Google, Apple and Facebook, the hosts its sign-in page sends to', () => {
    assert.deepEqual([...Q].sort(), ['accounts.google.com', 'accounts.youtube.com', 'appleid.apple.com', 'staticxx.facebook.com', 'www.facebook.com'])
    for (const u of [GOOGLE, APPLE, FACEBOOK, 'https://accounts.google.com/v3/signin/identifier', 'https://ACCOUNTS.GOOGLE.COM/x', 'https://accounts.youtube.com/accounts/SetSID', 'https://staticxx.facebook.com/x/connect/xd_arbiter/']) {
      assert.equal(isSignInUrl(u, Q), true, u)
    }
  })
  it('exact hosts only: no look-alikes, no other subdomains', () => {
    for (const u of [
      'https://accounts.google.com.evil.example/',
      'https://evil-accounts.google.com/',
      'https://xaccounts.google.com/',
      'https://google.com/',
      'https://www.google.com/accounts/SetSID',
      'https://mail.google.com/',
      'https://apple.com/',
      'https://idmsa.apple.com/',
      'https://facebook.com/',
      'https://m.facebook.com/',
      'https://accounts.google.com./',
      'https://accounts.google.com@evil.example/',
      'https://evil.example/?u=https://accounts.google.com/',
    ]) assert.equal(isSignInUrl(u, Q), false, u)
  })
  it('https on the usual port only, and nothing that is not a web page', () => {
    for (const u of [
      'http://accounts.google.com/',
      'https://accounts.google.com:8443/',
      'https://user:pw@accounts.google.com/',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'about:blank',
      'not a url',
      '',
    ]) assert.equal(isSignInUrl(u, Q), false, u)
  })
  it('a store with no list (Bandcamp) has no sign-in pages', () => {
    for (const u of [GOOGLE, APPLE, FACEBOOK]) assert.equal(isSignInUrl(u, []), false, u)
  })
})

describe('a page the store opens as a popup (window.open)', () => {
  it('a sign-in page gets its own window, so it can answer the page that opened it', () => {
    for (const u of [GOOGLE, APPLE, FACEBOOK]) assert.equal(storePopup(u, isAllowedQobuzNavUrl, Q), 'sign-in-window', u)
  })
  it('the store’s own pages load in the store, as before', () => {
    assert.equal(storePopup('https://play.qobuz.com/album/1', isAllowedQobuzNavUrl, Q), 'load-here')
  })
  it('any other web page goes to the system browser, as before; anything else nowhere', () => {
    assert.equal(storePopup('https://evil.example/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(storePopup('http://accounts.google.com/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(storePopup('https://accounts.google.com.evil.example/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(storePopup('javascript:alert(1)', isAllowedQobuzNavUrl, Q), 'refuse')
    assert.equal(storePopup('about:blank', isAllowedQobuzNavUrl, Q), 'refuse')
  })
  it('Bandcamp: unchanged, a Google page still goes to the system browser', () => {
    assert.equal(storePopup(GOOGLE, isAllowedBandcampNavUrl, []), 'external')
    assert.equal(storePopup('https://bandcamp.com/x', isAllowedBandcampNavUrl, []), 'load-here')
  })
})

describe('the store window going to another page (a redirect-style sign-in)', () => {
  it('Qobuz may go to a sign-in page and back', () => {
    for (const u of [GOOGLE, APPLE, FACEBOOK, 'https://www.qobuz.com/signin', 'https://play.qobuz.com/discover']) {
      assert.equal(storeNavigation(u, isAllowedQobuzNavUrl, Q), 'allow', u)
    }
  })
  it('anything else is not shown in the store: the system browser for a web page, else nowhere', () => {
    assert.equal(storeNavigation('https://evil.example/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(storeNavigation('https://www.google.com/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(storeNavigation('file:///etc/passwd', isAllowedQobuzNavUrl, Q), 'refuse')
  })
  it('Bandcamp: unchanged', () => {
    assert.equal(storeNavigation(GOOGLE, isAllowedBandcampNavUrl, []), 'external')
    assert.equal(storeNavigation('https://bandcamp.com/', isAllowedBandcampNavUrl, []), 'allow')
  })
})

describe('where the sign-in window may go', () => {
  it('between the sign-in pages', () => {
    for (const u of [GOOGLE, APPLE, FACEBOOK, 'https://accounts.youtube.com/accounts/SetSID']) assert.equal(signInWindowNavigation(u, isAllowedQobuzNavUrl, Q), 'stay', u)
  })
  it('back to the store: the store window takes the page, the sign-in window closes', () => {
    assert.equal(signInWindowNavigation('https://www.qobuz.com/signin/apple', isAllowedQobuzNavUrl, Q), 'back-to-store')
    assert.equal(signInWindowNavigation('https://play.qobuz.com/discover', isAllowedQobuzNavUrl, Q), 'back-to-store')
  })
  it('anywhere else: the system browser for a web page, else nowhere', () => {
    assert.equal(signInWindowNavigation('https://evil.example/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(signInWindowNavigation('https://support.google.com/accounts', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(signInWindowNavigation('http://accounts.google.com/', isAllowedQobuzNavUrl, Q), 'external')
    assert.equal(signInWindowNavigation('javascript:alert(1)', isAllowedQobuzNavUrl, Q), 'refuse')
  })
})
