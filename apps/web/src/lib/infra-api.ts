import { createServerFn } from '@tanstack/react-start'

export const getInfraStatus = createServerFn({ method: 'GET' }).handler(async () => {
  const { infraStatus } = await import('../server/infra.server')
  return infraStatus()
})
