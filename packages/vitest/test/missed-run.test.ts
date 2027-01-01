import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const FIXTURE = join(import.meta.dirname, 'fixtures/missed-run.ts')

/** A process of its own: what is tested is how it ends. */
function run(env: Record<string, string>, ...args: string[]) {
  const { PATH = '' } = process.env
  const result = spawnSync(
    process.execPath,
    ['--conditions=@circi/source', FIXTURE, 'run', '--reporter=dot', ...args],
    { env: { PATH, VITEST: 'true', CI: 'true', ...env }, encoding: 'utf8' },
  )
  return { status: result.status, output: result.stdout + result.stderr }
}

describe('a Vitest 4 run that nothing of ours is part of', () => {
  it('fails with wait, of the plugin or of a listed reporter, and says why', () => {
    for (const listed of ['', '1']) {
      const { status, output } = run({ MISSED_WAIT: '1', MISSED_LISTED: listed })
      expect(output).toContain('[circi] error: nothing uploaded, and wait or strict is set')
      expect(status).toBe(1)
    }
  })

  it('only says so without wait', () => {
    const { status, output } = run({})
    expect(output).toContain('[circi] nothing uploaded: no project of this run uses circi()')
    expect(status).toBe(0)
  })

  it('has nothing to say about some projects only, or a Vite server', () => {
    expect(run({ MISSED_WAIT: '1' }, '--project', 'unit')).toEqual({ status: 0, output: '' })
    expect(run({ MISSED_WAIT: '1', VITEST: '' })).toEqual({ status: 0, output: '' })
  })
})
