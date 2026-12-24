import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { darkPageColour, coverColour, pageColourHex, whiteContrast, toHex, PAGE_INK, PAGE_GREY, averageRgb } from '../../common/page-tint.ts'

// The page colour of the artist and album pages (Brief 275). The phone's rule, value for value
// (JakeTunesMobile ios ArtistStage.swift ArtistPageTint.dark; its tests: ArtistPagePlanTests).

describe('the page colour', () => {
  test('is always dark enough for white type (13:1 or better), over the whole cube', () => {
    for (let r = 0; r <= 1; r += 0.125) for (let g = 0; g <= 1; g += 0.125) for (let b = 0; b <= 1; b += 0.125) {
      const d = darkPageColour({ r, g, b })
      assert.ok(whiteContrast(d) >= 13, `${r} ${g} ${b} → ${toHex(d)} is ${whiteContrast(d).toFixed(2)}:1`)
    }
  })

  test('a grey cover gives the neutral page #121214, not a tinted one', () => {
    assert.equal(toHex(darkPageColour({ r: 0.5, g: 0.5, b: 0.5 })), PAGE_GREY)
    assert.equal(PAGE_GREY, '#121214')
    // Just under a tenth saturated is still grey; at a tenth it takes its hue.
    assert.equal(toHex(darkPageColour({ r: 1, g: 0.91, b: 0.91 })), PAGE_GREY)
    assert.notEqual(toHex(darkPageColour({ r: 1, g: 0.89, b: 0.89 })), PAGE_GREY)
    assert.equal(toHex(darkPageColour({ r: 0, g: 0, b: 0 })), PAGE_GREY, 'black has no hue')
  })

  test('nothing known yet gives ink #0B0B0A', () => {
    assert.equal(pageColourHex(null), PAGE_INK)
    assert.equal(pageColourHex(undefined), PAGE_INK)
    assert.equal(PAGE_INK, '#0B0B0A')
  })

  test('the hue is kept, saturation capped at 0.62, brightness 0.165', () => {
    // The approved drawing's Nevermind blue: hue 205°, saturation 0.62 → #101F2A.
    assert.equal(pageColourHex({ r: 96 / 255, g: 186 / 255, b: 252 / 255 }), '#101F2A')
    // Pure red: 0.165 bright, 0.62 saturated.
    const red = darkPageColour({ r: 1, g: 0, b: 0 })
    assert.ok(Math.abs(red.r - 0.165) < 1e-9)
    assert.ok(Math.abs(red.g - 0.165 * (1 - 0.62)) < 1e-9)
    assert.equal(red.g, red.b)
    // A pale colour keeps its own (lower) saturation.
    const pale = darkPageColour({ r: 0.5, g: 0.5, b: 1 })
    assert.ok(Math.abs(pale.b - 0.165) < 1e-9)
    assert.ok(Math.abs(pale.r - 0.165 * 0.5) < 1e-9)
  })

  test('yellow and green (hues 40° to 190°) are held lower: 0.135', () => {
    const max = (c: { r: number; g: number; b: number }) => Math.max(c.r, c.g, c.b)
    assert.ok(Math.abs(max(darkPageColour({ r: 0, g: 1, b: 0 })) - 0.135) < 1e-9, 'green, 120°')
    assert.ok(Math.abs(max(darkPageColour({ r: 1, g: 1, b: 0 })) - 0.135) < 1e-9, 'yellow, 60°')
    assert.ok(Math.abs(max(darkPageColour({ r: 1, g: 0.68, b: 0 })) - 0.135) < 1e-9, '41° is inside')
    assert.ok(Math.abs(max(darkPageColour({ r: 1, g: 0.65, b: 0 })) - 0.165) < 1e-9, '39° is outside')
    assert.ok(Math.abs(max(darkPageColour({ r: 0, g: 1, b: 1 })) - 0.135) < 1e-9, 'cyan, 180°')
    assert.ok(Math.abs(max(darkPageColour({ r: 0, g: 0.85, b: 1 })) - 0.135) < 1e-9, '189° is inside')
    assert.ok(Math.abs(max(darkPageColour({ r: 0, g: 0.82, b: 1 })) - 0.165) < 1e-9, '191° is outside')
    assert.ok(Math.abs(max(darkPageColour({ r: 0, g: 0, b: 1 })) - 0.165) < 1e-9, 'blue, 240°')
  })
})

describe('a cover\'s colour', () => {
  test('is its average, saturation ×1.6, brightness held to 0.85 (the phone\'s ArtworkColorExtractor)', () => {
    const c = coverColour({ r: 0.2, g: 0.4, b: 0.6 })
    // saturation (0.6-0.2)/0.6 = 0.667 × 1.6 → 1; value 0.6; hue 210°
    assert.ok(Math.abs(c.b - 0.6) < 1e-9)
    assert.ok(Math.abs(c.r - 0) < 1e-9)
    assert.ok(Math.abs(c.g - 0.3) < 1e-9)
    const bright = coverColour({ r: 1, g: 0.9, b: 0.9 })
    assert.ok(Math.abs(bright.r - 0.85) < 1e-9, 'value clamped')
    assert.ok(Math.abs(bright.g - 0.85 * (1 - 0.16)) < 1e-9, 'saturation 0.1 × 1.6')
    assert.deepEqual(coverColour({ r: 0.5, g: 0.5, b: 0.5 }), { r: 0.5, g: 0.5, b: 0.5 })
  })

  test('the average is over every pixel, alpha ignored', () => {
    // two RGBA pixels: (255, 0, 0) and (0, 0, 255)
    const avg = averageRgb(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 0]))
    assert.deepEqual(avg, { r: 0.5, g: 0, b: 0.5 })
    assert.equal(averageRgb(new Uint8ClampedArray([])), null)
  })

  test('hex is two digits a channel, rounded', () => {
    assert.equal(toHex({ r: 0.070, g: 0.070, b: 0.078 }), '#121214')
    assert.equal(toHex({ r: 1, g: 0, b: 0.5 }), '#FF0080')
  })
})
