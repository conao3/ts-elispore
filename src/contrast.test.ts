import { readFileSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"

type Rgb = [number, number, number]
type Color = { rgb: Rgb; alpha: number }

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8")
const css = read("./style.css")

function parseColor(hex: string): Color {
  const pairs =
    hex.length <= 5 ? hex.match(/[^#]/g)?.map((digit) => digit + digit) : hex.slice(1).match(/../g)
  const [r = 0, g = 0, b = 0, a = 255] = (pairs ?? []).map((pair) => Number.parseInt(pair, 16))
  return { rgb: [r, g, b], alpha: a / 255 }
}

/** The custom properties of each theme that hold a color. */
function themes(source: string) {
  const blocks = [...source.matchAll(/:root \{([^}]*)\}/g)].map(([, body = ""]) =>
    Object.fromEntries(
      [...body.matchAll(/--([\w-]+): (#[0-9a-f]+);/g)].map(([, name = "", hex = ""]) => [
        name,
        parseColor(hex),
      ]),
    ),
  )
  const [light = {}, dark = {}] = blocks
  return { light, dark: { ...light, ...dark } }
}

/** `top` over the opaque color `base`, with `alpha` of `top`. */
const blend = (top: Rgb, base: Rgb, alpha: number): Rgb => [
  top[0] * alpha + base[0] * (1 - alpha),
  top[1] * alpha + base[1] * (1 - alpha),
  top[2] * alpha + base[2] * (1 - alpha),
]

function luminance(rgb: Rgb): number {
  const [r = 0, g = 0, b = 0] = rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: Rgb, b: Rgb): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].toSorted((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const surfaces = ["bg", "surface", "subtle"]
/** Text tokens and the backgrounds that they have in the stylesheet. */
const pairs = [
  ...["ink", "muted", "accent", "accent-hover"].flatMap((text) =>
    surfaces.map((background) => [text, background] as const),
  ),
  ["warning", "bg"],
  ["warning", "surface"],
  ["success", "surface"],
  ["success", "subtle"],
  ["success", "success-subtle"],
  ["ink", "success-subtle"],
  ["on-accent", "accent"],
  ["on-accent", "accent-hover"],
  ["bg", "ink"],
] as const

describe.each(Object.entries(themes(css)))("text contrast of the %s theme", (_, tokens) => {
  const color = (name: string) => {
    const value = tokens[name]
    if (!value) throw new Error(`No color --${name}`)
    return value
  }

  it.each(pairs)("--%s on --%s passes WCAG AA", (text, background) => {
    expect(contrast(color(text).rgb, color(background).rgb)).toBeGreaterThanOrEqual(4.5)
  })

  it("passes WCAG AA on tinted backgrounds", () => {
    const surface = color("surface").rgb
    const accent = color("accent").rgb
    const tint = color("query-token-bg")
    expect(contrast(accent, blend(accent, surface, 0.08))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(accent, blend(accent, surface, 0.14))).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(color("query-token").rgb, blend(tint.rgb, surface, tint.alpha)),
    ).toBeGreaterThanOrEqual(4.5)
  })
})

it("uses the same accent on the page for missing addresses", () => {
  const site = themes(css)
  const missing = themes(read("../public/404.html"))
  for (const theme of ["light", "dark"] as const)
    expect(missing[theme].accent).toEqual(site[theme].accent)
})
