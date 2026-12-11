import { defineConfig } from '@playwright/test'
// Workers re-evaluate this file: keep the name the main process chose (it is in their env).
const name = process.env.HM_E2E_DB ?? `hm_e2e_${process.pid}`
const source = process.env.DATABASE_URL ?? 'postgres://horsemoon:horsemoon@localhost:5432/horsemoon'
const admin = new URL(process.env.HM_TEST_ADMIN_URL ?? source)
admin.pathname = `/${name}`
// The Gateway reads the same per-run database through its own least-privilege role.
const gatewayDb = new URL(admin)
gatewayDb.username = 'hm_gateway'
gatewayDb.password = process.env.GATEWAY_DB_PASSWORD ?? 'hm_gateway_dev'
process.env.HM_E2E_DB = name
process.env.HM_E2E_DB_URL = admin.toString()
const web = 'http://127.0.0.1:4317'
const gateway = 'http://127.0.0.1:4318'
const secret = 'e2e-only-internal-secret-0123456789abcdef0123456789'
export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  globalTeardown: './tests/teardown.ts',
  use: {
    baseURL: web,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Started in order: the database is created and seeded with a real market slice
  // (scripts/e2e-seed-market.mjs) before the Gateway opens it, then the web server.
  webServer: [
    {
      command: [
        `node scripts/test-db.mjs up ${name}`,
        `node scripts/e2e-seed-market.mjs ${name}`,
        'cd ../../services/gateway',
        'go build -o bin/hm-gateway-e2e ./cmd/api',
        'exec bin/hm-gateway-e2e',
      ].join(' && '),
      url: `${gateway}/healthz`,
      reuseExistingServer: false,
      timeout: 120000,
      stdout: 'ignore',
      env: {
        // test-db.mjs / e2e-seed-market.mjs: superuser on the cluster, read-only on `source`.
        HM_TEST_ADMIN_URL: admin.toString(),
        HM_E2E_SOURCE_URL: source,
        DATABASE_URL: gatewayDb.toString(),
        HM_INTERNAL_SECRET: secret,
        HM_WS_SECRET: secret,
        HM_AUTH_JWKS_URL: `${web}/api/auth/jwks`,
        HM_AUTH_ISSUER: web,
        HM_GATEWAY_ADDR: ':4318',
        REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379/0',
      },
    },
    {
      command: 'pnpm start',
      url: web,
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        PORT: '4317',
        WEB_DATABASE_URL: admin.toString(),
        BETTER_AUTH_URL: web,
        BETTER_AUTH_SECRET: 'e2e-only-secret-0123456789abcdef0123456789abcdef',
        BETTER_AUTH_API_KEY: '',
        SMTP_URL: 'smtp://127.0.0.1:1025',
        HM_MARKET_SOURCE: 'gateway',
        HM_GATEWAY_URL: gateway,
        HM_INTERNAL_SECRET: secret,
        HM_WS_SECRET: secret,
        HM_ADMIN_EMAILS: 'admin-e2e@test.local,paid-e2e@test.local,paid-screens-e2e@test.local',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
      },
    },
  ],
  reporter: 'list',
})
