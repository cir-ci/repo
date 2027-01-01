/** What the plugin hands the browser (through `test.provide`), under one key. */
export const PROVIDE_KEY = 'circi:screenshots'

export interface BrowserSettings {
  /** Also compare locally, as Vitest does without the plugin. */
  local: boolean
  /** Where captures go: absolute, or relative to the project root. */
  dir: string
  /** What test files are named relative to. Default: the project root. */
  root?: string
  /** `@firefox`: ends the names of a browser that runs the same test files as an earlier one. */
  suffix?: string
  /** The file system takes `Button.png` and `button.png` for one file. */
  ignoreCase?: boolean
}

declare module 'vitest' {
  interface ProvidedContext {
    'circi:screenshots': BrowserSettings
  }
}
