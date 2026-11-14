/**
 * UI language: Vietnamese (source) and English.
 * Strings are keyed by their Vietnamese text, so untranslated copy falls back to Vietnamese.
 * Preference persisted in localStorage['hm-lang']; LANG_BOOT sets <html lang> before paint.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { Languages } from 'lucide-react'
import type React from 'react'
import { EN } from '../locales/en'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type Lang = 'vi' | 'en'

export const LANG_COOKIE = 'hm-lang'
const writeLangCookie = (l: Lang) => `${LANG_COOKIE}=${l};path=/;max-age=31536000;samesite=lax`

/** Before first paint: mirror a localStorage-only preference into <html lang> and the cookie the server reads. */
export const LANG_BOOT =
  "try{var l=localStorage.getItem('hm-lang');if(l==='en'||l==='vi'){document.documentElement.lang=l;if(document.cookie.indexOf('hm-lang=')<0)document.cookie='hm-lang='+l+';path=/;max-age=31536000;samesite=lax'}}catch(e){}"

const DICTS: Record<Lang, Record<string, string>> = { vi: {}, en: EN }

/** Non-hook lookup for code that already has `lang` (formatters, constants). */
export const translate = (lang: Lang, vi: string) => DICTS[lang][vi] ?? vi

/** Error texts that carry values, as thrown by server functions and lib/workspace ({x} = the value). */
const ERROR_TEMPLATES = [
  'Gói {p} theo dõi tối đa {n} mã.',
  'Gói {p} đặt được tối đa {n} cảnh báo.',
  'Gói {p} không có kênh {c}.',
  'Gói {p} tạo được tối đa {n} agent.',
  'Gói Free có {n} câu hỏi mỗi ngày. Bạn đã dùng hết hôm nay.',
  'Mã không có trong dữ liệu: {s}.',
  'Ngành không có trong dữ liệu: {s}.',
  'Chưa có dữ liệu cho {s}.',
  'Không đủ cổ phiếu {s} để bán ngày {d}.',
  'Lịch chạy không hợp lệ: {s}',
].map((vi) => ({
  vi,
  slots: vi.match(/\{\w+\}/g) ?? [],
  re: new RegExp(`^${vi.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(.+)')}$`),
}))

/**
 * Errors reach the page as Vietnamese text (server functions, lib/workspace, auth-client).
 * Translate them where they are shown: exact text first, then the templates above.
 */
export function translateError(lang: Lang, message: string) {
  if (lang === 'vi' || !message || DICTS.en[message]) return translate(lang, message)
  for (const { vi, slots, re } of ERROR_TEMPLATES) {
    const m = re.exec(message)
    const en = DICTS.en[vi]
    if (m && en) return slots.reduce((out, slot, i) => out.replace(slot, m[i + 1]), en)
  }
  return message
}

interface I18n {
  lang: Lang
  setLang: (l: Lang) => void
  t: (vi: string) => string
}
const ctxStore = globalThis as { __hm_ctx_i18n?: React.Context<I18n | null> }
const Ctx = (ctxStore.__hm_ctx_i18n ??= createContext<I18n | null>(null))

export function LangProvider({
  children,
  initial = 'vi',
}: {
  children: ReactNode
  /** Language the server rendered (from the cookie), so hydration matches and nothing flips. */
  initial?: Lang
}) {
  const [lang, setLangState] = useState<Lang>(initial)
  useEffect(() => {
    try {
      const l = localStorage.getItem('hm-lang')
      if (l === 'en' || l === 'vi') {
        setLangState(l)
        document.documentElement.lang = l
      }
    } catch {
      /* storage unavailable */
    }
  }, [])
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    document.documentElement.lang = l
    document.cookie = writeLangCookie(l)
    try {
      localStorage.setItem('hm-lang', l)
    } catch {
      /* storage unavailable */
    }
  }, [])
  const t = useCallback((vi: string) => DICTS[lang][vi] ?? vi, [lang])
  useTranslatedTitle(lang)
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>
}

/** Falls back to Vietnamese passthrough outside the provider (tests, isolated renders). */
export function useI18n(): I18n {
  return useContext(Ctx) ?? { lang: 'vi', setLang: () => {}, t: (s) => s }
}
export const useT = () => useI18n().t

/** Icon button showing the current language; a click switches to the other one. */
export function LangToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useI18n()
  const label = t(lang === 'vi' ? 'Chuyển sang tiếng Anh' : 'Chuyển sang tiếng Việt')
  return (
    <button
      type="button"
      onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
      className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!gap-1 !px-2', className)}
      aria-label={label}
      title={label}
    >
      <Languages size={16} strokeWidth={1.6} aria-hidden />
      <span className="f-mono text-micro c-lime" aria-hidden>
        {lang.toUpperCase()}
      </span>
    </button>
  )
}

/**
 * Route titles are authored in Vietnamese ("Hiệu suất · Bộ lọc · Horsemoon") by
 * each route's head(); translate them part by part when EN is on. Watches <head>
 * because the router rewrites <title> on every navigation.
 */
const titleSrc = { vi: '', shown: '' }
function useTranslatedTitle(lang: Lang) {
  useEffect(() => {
    const apply = () => {
      const cur = document.title
      if (cur !== titleSrc.shown) titleSrc.vi = cur // router set a fresh VI title
      const out =
        lang === 'en'
          ? titleSrc.vi
              .split(' · ')
              .map((p) => DICTS.en[p] ?? p)
              .join(' · ')
          : titleSrc.vi
      titleSrc.shown = out
      if (out !== cur) document.title = out
    }
    apply()
    const mo = new MutationObserver(apply)
    mo.observe(document.head, { subtree: true, childList: true, characterData: true })
    return () => mo.disconnect()
  }, [lang])
}
