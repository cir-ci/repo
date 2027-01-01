# @circi/vitest

The [CirCI](https://circi.dev) plugin for Vitest browser mode. Your tests keep Vitest's own `toMatchScreenshot`; the plugin writes each screenshot to `.circi/screenshots/vitest/<test file>/<name>.png` and uploads them to your CirCI server when the run ends. CirCI compares and reviews them.

```ts
import { circi } from '@circi/vitest'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [circi({ name: 'vitest-chromium' })],
  test: {
    browser: { enabled: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
  },
})
```

```ts
await expect.element(page.getByRole('button')).toMatchScreenshot('button/primary')
```

By default (`local: false`) nothing is compared or stored locally and a test never fails on pixels. With `local: true`, Vitest's normal comparison also runs and the screenshots are uploaded as well.

The plugin uploads whatever `--reporter` or `reporters` say. In a monorepo, put it in the root config (projects inherit it) or in the projects' own configs: the plugins with the same `name` send one build, named by test file from the folder Vitest was started in (`packages/a/src/button.test.ts/primary`), and each other `name` its own.

With several browsers in one run (`instances: [{ browser: 'chromium' }, { browser: 'firefox' }]`), the first keeps the plain names and the others' end with the browser, `primary@firefox`, or with the instance's `name` when the browser is the same. To review each browser as a build of its own, run them apart (`--project firefox`) with a different `name` each.

Two different names that come out as one file (`price: 5` and `price: $5`) fail the test that takes the second.

A run whose tests failed, or that was interrupted, uploads nothing: the screenshots it didn't take would show up in CirCI as removed. Set `uploadOnFailure: true` to upload anyway (it is on by default with `local: true`, where a changed screenshot fails its test).

With `wait: true` the run is a gate: it fails while changes need review, and also when the upload fails, when no screenshot was taken, or when CI has no `CIRCI_TOKEN`. Runs that get no secrets are skipped with a line that says so: a pull request from a fork, Dependabot, or a run inside a GitHub fork. In a monorepo, a project's own `wait` wins over the root's.

To host Vitest's HTML report next to the screenshots, so reviewers can open the run's results, set `site`:

```ts
circi({ name: 'vitest-chromium', site: true })
```

The plugin adds Vitest's `html` reporter itself when `@vitest/ui` is installed (otherwise add `reporters: ['default', 'html']`). The report, the folder the `html` reporter writes (`.vitest`, or its `outputDir`), is uploaded after the screenshots, as a site named `vitest-report` (`site: { name }` renames it), and only when the screenshots were, from the first shard of a sharded run. `site: { dir: 'report' }` hosts a folder of your own instead. If the report isn't there, one line says so and the run is unaffected; a failed site upload only fails the run with `strict`.

`circiScreenshot` was removed in 0.3.0; see the [migration guide](https://circi.dev/ci/vitest/#migrating-from-circiscreenshot).

Tested with Vitest 5.1 (Chromium through Playwright); needs Node 22 or later.

- [Vitest plugin documentation](https://circi.dev/ci/vitest/)
- [Changelog](https://github.com/cir-ci/repo/blob/main/packages/vitest/CHANGELOG.md)

Licensed under the [MIT License](LICENSE), so you can add it to any project. The CirCI server it talks to is GPL-3.0-only.
