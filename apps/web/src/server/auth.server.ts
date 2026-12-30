import { dash } from '@better-auth/infra'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { admin, jwt } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { PostgresDialect } from 'kysely'
import { getPool } from './pg.server'
import { sendMail } from './mail.server'
import { isAdmin, isAdminEmail } from './admins'

type Env = Record<string, string | undefined>

// Mail is never awaited, so response timing cannot reveal which addresses exist.
function mailInBackground(kind: string, m: { to: string; subject: string; text: string }) {
  sendMail(m).catch((e) => console.error('auth mail failed', kind, m.to, e))
}

// The only /admin/* endpoints the app exposes; roles change through HM_ADMIN_EMAILS alone.
const ADMIN_PATHS = new Set([
  '/admin/list-users',
  '/admin/list-user-sessions',
  '/admin/ban-user',
  '/admin/unban-user',
  '/admin/remove-user',
])
const PROTECTED_PATHS = new Set(['/admin/ban-user', '/admin/remove-user'])
// Dashboard endpoints that read or write any table, or mint sessions for other people.
const DASH_BLOCKED = new Set(['/dash/execute-adapter', '/dash/impersonate-user'])

export function createAuth(env: Env) {
  const secret = env.BETTER_AUTH_SECRET ?? ''
  if (secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be at least 32 characters.')
  if (/change-me/i.test(secret))
    throw new Error('BETTER_AUTH_SECRET is the public placeholder; run: openssl rand -hex 32')
  if (!env.BETTER_AUTH_URL) throw new Error('BETTER_AUTH_URL is not set (see infra/.env.example).')
  if (!env.SMTP_URL) throw new Error('SMTP_URL is not set (see infra/.env.example).')
  const apiKey = env.BETTER_AUTH_API_KEY?.trim()
  const trustedProxies = (env.TRUSTED_PROXIES ?? '127.0.0.1,::1')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret,
    database: {
      dialect: new PostgresDialect({ pool: getPool() }),
      type: 'postgres',
      schemaName: 'app',
    },
    user: {
      modelName: 'users',
      deleteUser: { enabled: true },
      fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    session: {
      modelName: 'sessions',
      fields: {
        userId: 'user_id',
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    account: {
      modelName: 'accounts',
      fields: {
        userId: 'user_id',
        accountId: 'account_id',
        providerId: 'provider_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    verification: {
      modelName: 'verifications',
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 72,
      revokeSessionsOnPasswordReset: true,
      // The made-up user answered for an existing email must match a real new one key for key.
      // Without this the admin plugin's `role` is null there and 'user' on a new account.
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        role: 'user',
        banned: false,
        banReason: null,
        banExpires: null,
        ...additionalFields,
        id,
      }),
      sendResetPassword: async ({ user, url }) =>
        mailInBackground('password reset', {
          to: user.email,
          subject: 'Đặt lại mật khẩu VietLens',
          text: `Chào bạn,\n\nMở liên kết sau để đặt mật khẩu mới (hết hạn sau 1 giờ):\n${url}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên.`,
        }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) =>
        mailInBackground('verification', {
          to: user.email,
          subject: 'Xác minh email VietLens',
          text: `Chào bạn,\n\nMở liên kết sau để xác minh email của bạn:\n${url}\n\nNếu bạn không đăng ký VietLens, hãy bỏ qua email này.`,
        }),
    },
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          socialProviders: {
            google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
          },
        }
      : {}),
    // 100 requests / 10 s per IP plus the stricter built-in sign-in rules; memory store (one instance).
    rateLimit: { enabled: true },
    // Rate limits key on X-Forwarded-For. A public deployment MUST sit behind a reverse proxy that
    // overwrites this header with the real client IP, or clients can spoof it (docs/15-self-host-dnse.md §6).
    advanced: {
      ipAddress: {
        ipAddressHeaders: ['x-forwarded-for'],
        trustedProxies,
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Role follows HM_ADMIN_EMAILS (verified email only) on every sign-in; returns nothing, so the session is unchanged.
          before: async (session, ctx) => {
            const ia = ctx?.context.internalAdapter
            if (!ia) return
            const u = await ia.findUserById(session.userId)
            if (!u) return
            const want = u.emailVerified && isAdminEmail(u.email) ? 'admin' : 'user'
            if ((u as { role?: string | null }).role !== want)
              await ia.updateUser(u.id, { role: want })
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const deny = (code: string) => new APIError('FORBIDDEN', { code, message: code })
        if (DASH_BLOCKED.has(ctx.path)) throw deny('DISABLED')
        // Postgres rejects NUL in text, so only a new email would fail (422) while a registered one
        // still gets the made-up 200: refuse it before the lookup.
        if (
          ctx.path === '/sign-up/email' &&
          [ctx.body?.name, ctx.body?.image].some((v) => typeof v === 'string' && v.includes('\0'))
        )
          throw new APIError('BAD_REQUEST', {
            code: 'VALIDATION_ERROR',
            message: 'Invalid character',
          })
        if (!ctx.path.startsWith('/admin/')) return
        if (!ADMIN_PATHS.has(ctx.path)) throw deny('NOT_ADMIN')
        const session = await getSessionFromCtx(ctx)
        if (!session || !isAdmin(session.user)) throw deny('NOT_ADMIN')
        if (PROTECTED_PATHS.has(ctx.path) && typeof ctx.body?.userId === 'string') {
          const target = await ctx.context.internalAdapter.findUserById(ctx.body.userId)
          if (target && isAdminEmail(target.email)) throw deny('PROTECTED_ADMIN')
        }
      }),
      // "Not verified" is only ever answered to the right password, so signing up with an address and
      // then signing in would tell a new one (403) from a registered one (401). Answer both alike;
      // the fresh verification link has already been mailed by then. A thrown APIError would keep the
      // original 403 status, so return the whole response.
      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned
        if (
          ctx.path === '/sign-in/email' &&
          returned instanceof APIError &&
          returned.body?.code === 'EMAIL_NOT_VERIFIED'
        )
          return new Response(
            JSON.stringify({
              message: 'Invalid email or password',
              code: 'INVALID_EMAIL_OR_PASSWORD',
            }),
            {
              status: 401,
              statusText: 'UNAUTHORIZED',
              headers: { 'content-type': 'application/json' },
            },
          )
      }),
    },
    plugins: [
      jwt({
        jwks: { keyPairConfig: { alg: 'EdDSA', crv: 'Ed25519' } },
        jwt: {
          issuer: env.BETTER_AUTH_URL,
          audience: 'hm-gateway',
          expirationTime: '60s',
          definePayload: () => ({}),
        },
        schema: {
          jwks: {
            fields: {
              publicKey: 'public_key',
              privateKey: 'private_key',
              createdAt: 'created_at',
              expiresAt: 'expires_at',
            },
          },
        },
      }),
      admin({
        schema: {
          user: { fields: { banReason: 'ban_reason', banExpires: 'ban_expires' } },
          session: { fields: { impersonatedBy: 'impersonated_by' } },
        },
      }),
      // Hosted dashboard: only with a key, so tests and keyless installs never contact better-auth.com.
      ...(apiKey && (env.NODE_ENV !== 'production' || env.BETTER_AUTH_DASH === '1')
        ? [dash({ apiKey })]
        : []),
      tanstackStartCookies(),
    ],
  })
}

let auth: ReturnType<typeof createAuth> | undefined
export function getAuth() {
  return (auth ??= createAuth(process.env))
}
