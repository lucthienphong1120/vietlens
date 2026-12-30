/**
 * Tickers with a self-hosted company logo (public/assets/ticker-logos). Source, commit and sha256 of
 * each file: src/data/ticker-logos.json (kept out of the client bundle; the test keeps both in step).
 * A ticker that is not listed here shows text only: never guess a logo from a company name.
 */
const SVG =
  'VCB BID CTG TCB VPB MBB ACB HDB STB VIB TPB SSB MSB EIB OCB NAB BAB BVB KLB NVB PGB SGB VAB VBB ' +
  'SSI VND HCM VCI MBS SHS VIX FTS DSE BSI CTS AGR BVS VDS TCX VCK VPX ' +
  'BMI BIC PGI'
const PNG = 'SHB LPB ABB'

const FILES = new Map([
  ...SVG.split(' ').map((s) => [s, `${s.toLowerCase()}.svg`] as const),
  ...PNG.split(' ').map((s) => [s, `${s.toLowerCase()}.png`] as const),
])

export const LOGO_TICKERS = [...FILES.keys()]

export const tickerLogo = (symbol: string): string | undefined => {
  const file = FILES.get(symbol.toUpperCase())
  return file && `/assets/ticker-logos/${file}`
}
