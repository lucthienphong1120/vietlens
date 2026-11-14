const base = () => process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025'

type Summary = { ID: string; Created: string }

/**
 * Polls Mailpit for mail to `to` and returns the first URL in its text containing `pathPart`.
 * `since` (epoch ms) skips older mail, e.g. from an earlier run to the same fixed address.
 */
export async function mailLink(to: string, pathPart: string, since = 0): Promise<string> {
  const deadline = Date.now() + 10_000
  let id: string | undefined
  let lastError = 'no message found'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base()}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
      if (!res.ok) throw new Error(`search returned HTTP ${res.status}`)
      const body = (await res.json()) as { messages?: Summary[] }
      id = body.messages?.find((m) => Date.parse(m.Created) >= since)?.ID
      if (id) break
      lastError = 'no message found'
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!id) throw new Error(`mailLink: no mail to ${to} within 10s (${lastError})`)
  const res = await fetch(`${base()}/api/v1/message/${id}`)
  if (!res.ok) throw new Error(`mailLink: message ${id} returned HTTP ${res.status}`)
  const text = ((await res.json()) as { Text?: string }).Text ?? ''
  const link = text.match(/https?:\/\/[^\s<>"')\]]+/g)?.find((u) => u.includes(pathPart))
  if (!link) throw new Error(`mailLink: no URL containing "${pathPart}" in mail to ${to}:\n${text}`)
  return link
}
