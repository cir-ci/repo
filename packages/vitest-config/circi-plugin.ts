import type { ViteUserConfig } from 'vitest/config'

type Plugin = NonNullable<ViteUserConfig['plugins']>[number]
type CirciPlugin = (options: { name: string; wait: boolean; root: string }) => Plugin

function isCirciModule(module: unknown): module is { circi: CirciPlugin } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'circi' in module &&
    typeof module.circi === 'function'
  )
}

/**
 * The `circi()` plugin of the built @circi/vitest, for a visual run. `load` imports the package from
 * the caller's own folder by a variable, so a browser package's typecheck (DOM types only) doesn't
 * follow it into the plugin's and the CLI's Node code.
 */
export async function circiPlugin(
  load: (id: string) => Promise<unknown>,
  options: Parameters<CirciPlugin>[0],
): Promise<Plugin> {
  const module = await load('@circi/vitest')
  if (!isCirciModule(module)) throw new Error('@circi/vitest has no `circi` export: is it built?')
  return module.circi(options)
}
