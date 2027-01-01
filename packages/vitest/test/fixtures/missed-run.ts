import { circi, CirciReporter } from '../../src/index.ts'

/** What Vitest 4 does with a root plugin when no project has it and `--reporter` dropped its reporter. */
const options = process.env['MISSED_WAIT'] ? { wait: true } : {}
const plugin = circi(process.env['MISSED_LISTED'] ? {} : options)
const listed = process.env['MISSED_LISTED'] ? [new CirciReporter(options)] : []
plugin.config({ test: { reporters: listed } })
plugin.configureServer({ config: { test: {} } })
