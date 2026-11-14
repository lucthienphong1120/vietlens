import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminEmails, isAdmin, isAdminEmail } from './admins'

// Test addresses only (@test.local). Real admin emails live in infra/.env and are never committed.

afterEach(() => vi.unstubAllEnvs())

describe('HM_ADMIN_EMAILS parsing', () => {
  it('parses HM_ADMIN_EMAILS case-insensitively, ignores blanks, and reads the env on every call', () => {
    vi.stubEnv('HM_ADMIN_EMAILS', '  Admin@Test.Local , ,, second@TEST.local,\t')
    expect([...adminEmails()].sort()).toEqual(['admin@test.local', 'second@test.local'])

    vi.stubEnv('HM_ADMIN_EMAILS', 'third@test.local')
    expect([...adminEmails()]).toEqual(['third@test.local'])

    vi.stubEnv('HM_ADMIN_EMAILS', '')
    expect(adminEmails().size).toBe(0)
    vi.stubEnv('HM_ADMIN_EMAILS', ' , ,')
    expect(adminEmails().size).toBe(0)
  })

  it('treats an unset variable as an empty list', () => {
    delete process.env.HM_ADMIN_EMAILS
    expect(adminEmails().size).toBe(0)
    expect(isAdminEmail('admin@test.local')).toBe(false)
  })

  it('isAdminEmail matches whole addresses only, ignoring case', () => {
    vi.stubEnv('HM_ADMIN_EMAILS', 'admin@test.local')
    expect(isAdminEmail('ADMIN@test.local')).toBe(true)
    expect(isAdminEmail('xadmin@test.local')).toBe(false)
    expect(isAdminEmail('admin@test.local.evil')).toBe(false)
    expect(isAdminEmail('')).toBe(false)
  })
})

describe('isAdmin', () => {
  const base = {
    email: 'admin@test.local',
    emailVerified: true,
    role: 'admin' as string | null | undefined,
  }

  it('needs role admin, a verified email and env membership', () => {
    vi.stubEnv('HM_ADMIN_EMAILS', 'admin@test.local')
    expect(isAdmin(base)).toBe(true)
    expect(isAdmin({ ...base, email: 'Admin@Test.Local' })).toBe(true)

    expect(isAdmin({ ...base, role: 'user' })).toBe(false)
    expect(isAdmin({ ...base, role: null })).toBe(false)
    expect(isAdmin({ ...base, role: undefined })).toBe(false)
    expect(isAdmin({ ...base, emailVerified: false })).toBe(false)
    expect(isAdmin({ ...base, email: 'someone@test.local' })).toBe(false)
  })

  it('is revoked as soon as the address leaves the env list, without a role change', () => {
    vi.stubEnv('HM_ADMIN_EMAILS', 'admin@test.local')
    expect(isAdmin(base)).toBe(true)
    vi.stubEnv('HM_ADMIN_EMAILS', '')
    expect(isAdmin(base)).toBe(false)
  })
})
