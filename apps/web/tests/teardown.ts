// @ts-expect-error plain .mjs script without types
import { dropTestDb } from '../scripts/test-db.mjs'

export default async function globalTeardown() {
  const name = process.env.HM_E2E_DB
  if (!name?.startsWith('hm_e2e_')) throw new Error('teardown: HM_E2E_DB is not set')
  await dropTestDb(name)
}
