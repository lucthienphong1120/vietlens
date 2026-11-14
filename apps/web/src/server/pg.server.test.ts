import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPool } from './pg.server'

afterEach(() => vi.restoreAllMocks())

describe('getPool', () => {
  it('logs an idle-client error instead of crashing the process', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const err = new Error('terminating connection due to administrator command')
    expect(() => getPool().emit('error', err)).not.toThrow()
    expect(log).toHaveBeenCalledWith(expect.any(String), err)
  })
})
