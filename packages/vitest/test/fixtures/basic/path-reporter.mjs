import { CirciReporter } from '../../../src/index.ts'

/** Given as a path (`--reporter=./path-reporter.mjs`), so no config lists an instance of it. */
export default class PathReporter extends CirciReporter {
  constructor() {
    super({ name: 'mine', wait: true })
  }
}
