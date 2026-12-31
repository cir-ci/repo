#!/usr/bin/env node
// Copies the app's version (apps/server/package.json, bumped by `changeset version`) into the Helm
// chart's Chart.yaml: the chart is released with the app, its `version` and `appVersion` both the
// app's, and the image tag defaults to appVersion. And into the Compose files, as the app's and Caddy's
// images they run by default, and .env.example's example. Runs from `pnpm version-packages`;
// packages/config/test/deploy-settings.test.ts fails when they differ.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'apps/server/package.json'), 'utf8'))

function sync(path, ...replacements) {
  const file = join(root, path)
  let text = readFileSync(file, 'utf8')
  for (const [pattern, line] of replacements) {
    if (!pattern.test(text)) throw new Error(`${path} has no line like ${pattern}`)
    text = text.replace(pattern, line)
  }
  writeFileSync(file, text)
  console.log(`${path}: ${version}`)
}

sync(
  'deploy/helm/circi/Chart.yaml',
  [/^version: .*$/m, `version: ${version}`],
  [/^appVersion: .*$/m, `appVersion: ${version}`],
)
for (const path of ['deploy/docker-compose.yml', 'deploy/docker-compose.caddy.yml']) {
  sync(path, [/\$\{CIRCI_VERSION:-[^}]*\}/, `\${CIRCI_VERSION:-${version}}`])
}
sync('deploy/.env.example', [/^# CIRCI_VERSION=.*$/m, `# CIRCI_VERSION=${version}`])
