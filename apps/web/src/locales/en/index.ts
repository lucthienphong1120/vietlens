import { core } from './core'
import { ai } from './ai'
import { markets } from './markets'
import { opportunities } from './opportunities'
import { workspace } from './workspace'
import { stocks } from './stocks'
import { landing } from './landing'
import { shared } from './shared'
import { canonical } from './canonical'
import { factors } from './factors'

export const EN: Record<string, string> = {
  ...core,
  ...ai,
  ...markets,
  ...opportunities,
  ...workspace,
  ...stocks,
  ...landing,
  ...shared,
  ...canonical,
  ...factors,
}
