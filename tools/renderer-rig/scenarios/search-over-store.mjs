// SEARCH OVER THE STORE: the search results open while Bandcamp's page is up. The page
// is a native view in the app, so what counts is when the app hides it and shows it.
const shown = []
export function setup(backend) {
  backend.override('bandcampSetVisible', (v) => { shown.push(v); return { ok: true } })
}

export default async function (h) {
  await h.step('Bandcamp', () => h.clickText('Bandcamp', { within: '.sidebar' }))
  await h.settle(300, 3000)
  shown.length = 0
  await h.focus({ selector: '.search-input' })
  await h.type('a', { gapMs: 30 })
  await h.waitFor(`!!document.querySelector('.search-panel')`)
  await h.settle(300, 3000)
  await h.screenshot('1-results')
  h.note('typed', [...shown])
  await h.type('b', { gapMs: 30 })
  await h.settle(300, 3000)
  h.note('typed more', [...shown])
  await h.click({ selector: '.search-clear' })
  await h.settle(300, 3000)
  h.note('cleared', [...shown])
}
