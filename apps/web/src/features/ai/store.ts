/**
 * Session state for Hỏi AI: chat threads and the question counter. A tiny module store
 * (useSyncExternalStore) so it survives navigation within the session. Answers are computed
 * on the server (askAi) and kept here once they arrive; the counter comes from the server.
 */
import { useSyncExternalStore } from 'react'
import type { AiMode, AiResponse } from './engine'

export type UserMsg = { role: 'user'; text: string; attach?: string | null }
export type AiMsg = {
  role: 'ai'
  q: string
  mode: AiMode
  done: boolean
  /** The server answer; absent while pending or when `error` is set. */
  resp?: AiResponse
  error?: string
  /** Characters shown when the user pressed Stop. */
  cut?: number
  key?: number
}
export type ChatMsg = UserMsg | AiMsg
export interface Thread {
  id: string
  title: string
  when: string
  msgs: ChatMsg[]
}

export interface AiState {
  threads: Thread[]
  /** Questions asked today and the daily limit (null = unlimited); null until the server answers. */
  usage: { used: number; limit: number | null } | null
}

const INITIAL: AiState = { threads: [], usage: null }

let state = INITIAL
const listeners = new Set<() => void>()

export function setAi(update: (s: AiState) => AiState) {
  state = update(state)
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useAi(): AiState {
  // Server render always uses the initial state so hydration matches.
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  )
}
