import { inject } from 'vitest'

process.env.WEB_DATABASE_URL = inject('webDatabaseUrl')

// Auth config for tests; mail is mocked where it matters (auth.server.test.ts).
process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret-0123'
process.env.BETTER_AUTH_URL = 'http://localhost:3000'
process.env.SMTP_URL = 'smtp://localhost:1'
// Never let a developer's dashboard key reach tests.
process.env.BETTER_AUTH_API_KEY = ''
// The app defaults to the Gateway; unit tests stay hermetic and opt in per test.
process.env.HM_MARKET_SOURCE = 'snapshot'
