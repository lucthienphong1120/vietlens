import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import { AppProvider } from '../lib/AppProvider'
import { FLAGS, HmProvider, THEME_BOOT } from '../lib/hm-state'
import { LANG_BOOT, LangProvider, translate } from '../lib/i18n'
import { NotFound } from '../components/NotFound'
import css from '../styles.css?url'
import geistLatin from '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url'
import geistVietnamese from '@fontsource-variable/geist-mono/files/geist-mono-vietnamese-wght-normal.woff2?url'
import jetbrainsLatin from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url'
import jetbrainsVietnamese from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-vietnamese-wght-normal.woff2?url'
import { getLangPref, getSessionTier, loadWorkspace } from '../lib/workspace-api'
// Latin + Vietnamese subsets of the faces on screen at first paint (body/numbers, headings).
const PRELOAD_FONTS = [geistLatin, geistVietnamese, jetbrainsLatin, jetbrainsVietnamese]
export const Route = createRootRoute({
  loader: async () => {
    const [workspace, tier, lang] = await Promise.all([
      loadWorkspace(),
      getSessionTier(),
      getLangPref(),
    ])
    return { workspace, tier, lang }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#0a0a0a' },
      { title: 'Horsemoon' },
      {
        name: 'description',
        content: 'Bàn phân tích thị trường, sóng ngành và không gian đầu tư Horsemoon.',
      },
    ],
    links: [
      // Preload the first-paint fonts so text doesn't re-size when they swap in.
      ...PRELOAD_FONTS.map((f) => ({
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: f,
        crossOrigin: 'anonymous' as const,
      })),
      { rel: 'stylesheet', href: css },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
    ],
    // Apply the saved theme before first paint (no dark → light flash).
    scripts: [{ children: LANG_BOOT }, ...(FLAGS.lightTheme ? [{ children: THEME_BOOT }] : [])],
  }),
  notFoundComponent: NotFound,
  errorComponent: ({ error, reset }) => {
    // Rendered outside LangProvider; LANG_BOOT has already set <html lang>.
    const lang =
      typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'vi'
    const t = (vi: string) => translate(lang, vi)
    return (
      <main className="p-10">
        <h1 className="text-2xl">{t('Không thể tải trang.')}</h1>
        <p role="alert" className="my-4 text-coral">
          {import.meta.env.DEV && error instanceof Error ? error.message : t('Đã xảy ra lỗi.')}
        </p>
        <button onClick={reset} className="border border-line px-4 py-2">
          {t('Thử lại')}
        </button>
      </main>
    )
  },
  component: Root,
})
function Root() {
  const { workspace, tier, lang } = Route.useLoaderData()
  return (
    // data-theme may be switched by THEME_BOOT before hydration.
    <html lang={lang} data-theme="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="hm min-h-screen bg-background text-foreground">
        <AppProvider initial={workspace}>
          <LangProvider initial={lang}>
            <HmProvider serverTier={tier}>
              <Outlet />
            </HmProvider>
          </LangProvider>
        </AppProvider>
        <Scripts />
      </body>
    </html>
  )
}
