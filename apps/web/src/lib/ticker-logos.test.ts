import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TickerLogo } from '../components/TickerLogo'
import manifest from '../data/ticker-logos.json'
import { LOGO_TICKERS, tickerLogo } from './ticker-logos'

const DIR = new URL('../../public/assets/ticker-logos/', import.meta.url)
const { logos } = manifest

describe('ticker logos', () => {
  it('code, manifest and files on disk list the same logos', () => {
    expect([...LOGO_TICKERS].sort()).toEqual(logos.map((l) => l.ticker).sort())
    expect(readdirSync(DIR).sort()).toEqual(logos.map((l) => l.file).sort())
    for (const l of logos) expect(tickerLogo(l.ticker)).toBe(`/assets/ticker-logos/${l.file}`)
    expect(new Set(logos.map((l) => l.vnlogosId)).size).toBe(logos.length)
  })

  it('files are the unmodified originals of one pinned commit', () => {
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/)
    for (const l of logos) {
      expect(l.source).toContain(`/RinNguyens/vnlogos/${manifest.commit}/`)
      const buf = readFileSync(new URL(l.file, DIR))
      expect(createHash('sha256').update(buf).digest('hex'), l.file).toBe(l.sha256)
      expect(buf.byteLength, l.file).toBeLessThan(30_000)
    }
  })

  it('SVGs are inert: no scripts, handlers, embedded content or external references', () => {
    const banned =
      /<!DOCTYPE|<!ENTITY|<script|<foreignObject|<image|\son\w+\s*=|javascript:|data:|@import|href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i
    for (const l of logos.filter((x) => x.file.endsWith('.svg')))
      expect(readFileSync(new URL(l.file, DIR), 'utf8').match(banned)?.[0], l.file).toBeUndefined()
  })

  it('maps look-alike codes to the right company', () => {
    const id = (t: string) => logos.find((l) => l.ticker === t)?.vnlogosId
    // Ticker BVB is BVBank; vnlogos uses the alias "BVB" for BaoViet Bank (id bvbh), which is not listed.
    expect(id('BVB')).toBe('bvb')
    expect(id('VND')).toBe('vndirect')
    expect(id('HCM')).toBe('hsc')
    expect(id('VPB')).toBe('vpb')
    expect(id('VPX')).toBe('vpbanks')
    expect(id('BID')).toBe('bidv')
    expect(id('BSI')).toBe('bsc')
    expect(id('BIC')).toBe('bic')
  })

  it('renders a decorative, fixed-size, lazy image, and nothing without a logo', () => {
    const html = renderToStaticMarkup(createElement(TickerLogo, { symbol: 'vcb' }))
    expect(html).toContain('src="/assets/ticker-logos/vcb.svg"')
    expect(html).toContain('alt=""')
    expect(html).toContain('width="44" height="16"')
    expect(html).toContain('loading="lazy"')
    // PVI is the holding company; the vnlogos mark reads "PVI Insurance" (its subsidiary).
    for (const symbol of ['HPG', 'BVH', 'PVI', 'SCB', '', 'constructor'])
      expect(renderToStaticMarkup(createElement(TickerLogo, { symbol }))).toBe('')
  })
})
