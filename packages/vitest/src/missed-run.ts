/**
 * Vitest 4 gives a root plugin no way back into a run when `--reporter` dropped its reporter and no
 * project has the plugin: nothing of ours is called again. So the root's server start arms a check for
 * the end of the process, which every part of ours that does get called turns off.
 */

const STATE = Symbol.for('circi.vitest.missedRun')

interface State {
  armed: boolean
  started: boolean
  fails: boolean
}

function isState(value: unknown): value is State {
  return typeof value === 'object' && value !== null && 'armed' in value
}

/** One for the process: Vite bundles a copy of this module into every config file. */
function state(): State {
  const existing: unknown = Reflect.get(globalThis, STATE)
  if (isState(existing)) return existing
  const fresh: State = { armed: false, started: false, fails: false }
  Reflect.set(globalThis, STATE, fresh)
  return fresh
}

/** A reporter of ours, or a project with the plugin, is part of the run: it does its own reporting. */
export function noteReporterStarted(): void {
  state().started = true
}

/** Flags of a run of only some projects, or of none. */
const NOT_A_WHOLE_RUN = /^--(?:project|merge-?reports)(?:=.*)?$/i

export function watchForMissedRun({ fails, log }: { fails: boolean; log: (line: string) => void }) {
  const run = state()
  run.fails ||= fails
  // A Vite dev server or build reads the same config file.
  if (run.armed || !process.env.VITEST) return
  const [command = '', ...flags] = process.argv.slice(2)
  if (command === 'list' || command === 'init') return
  if ([command, ...flags].some((arg) => NOT_A_WHOLE_RUN.test(arg))) return
  run.armed = true
  process.once('exit', () => {
    if (run.started) return
    log(
      `${run.fails ? '[circi] error: nothing uploaded, and wait or strict is set: ' : '[circi] nothing uploaded: '}${UNUSED}`,
    )
    if (run.fails) process.exitCode = 1
  })
}

export const UNUSED =
  "no project of this run uses circi(): a plugin in the root config reaches only the projects that extend it (extends: true), so add it to the projects' own configs"
