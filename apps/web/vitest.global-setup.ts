import type { TestProject } from 'vitest/node'
import { createTestDb, dropTestDb } from './scripts/test-db.mjs'

declare module 'vitest' {
  export interface ProvidedContext {
    webDatabaseUrl: string
  }
}

// One Postgres database for the whole run; every test file shares it.
export default async function setup(project: TestProject) {
  const db = await createTestDb('vitest')
  project.provide('webDatabaseUrl', db.url)
  return () => dropTestDb(db.name)
}
