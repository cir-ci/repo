import { IMAGE_SETTINGS, SETTING_NAMES, type SettingName } from '@circi/config'
import { describe, expect, it } from 'vitest'

import { run } from '#stack/docker.ts'
import { REPO_ROOT } from '#stack/paths.ts'

const PASSWORD = 'pg/pass#word?%41@:'

/**
 * deploy/docker-compose.yml hands each setting to the server under its own name: every setting set
 * to a value of its own, `docker compose config` (Compose's own reading of the file, no containers)
 * shows each one reaching the circi service unchanged. packages/config/test/deploy-settings.test.ts
 * checks the file lists them all; this checks the wiring.
 */
describe('deploy/docker-compose.yml', () => {
  it('passes every setting to the server under its own name', async () => {
    const fixedByCompose = new Set<SettingName>(['DATABASE_URL', 'STORAGE_PATH'])
    const image = new Set<SettingName>(IMAGE_SETTINGS)
    const passed = SETTING_NAMES.filter((name) => !image.has(name) && !fixedByCompose.has(name))
    const values = Object.fromEntries(passed.map((name) => [name, `value-of-${name}`]))

    const { stdout } = await run(
      'docker',
      [
        'compose',
        '--env-file',
        '/dev/null',
        '-f',
        'docker-compose.yml',
        'config',
        '--format',
        'json',
      ],
      { cwd: `${REPO_ROOT}/deploy`, env: { ...values, POSTGRES_PASSWORD: PASSWORD } },
    )
    const config: { services: { circi: { environment: Record<string, string> } } } =
      JSON.parse(stdout)
    const environment = config.services.circi.environment

    expect(Object.fromEntries(passed.map((name) => [name, environment[name]]))).toEqual(values)
    // The password stays out of the URL, where its special characters would need encoding.
    expect(environment['DATABASE_URL']).toBe('postgres://circi@postgres:5432/circi')
    expect(environment['PGPASSWORD']).toBe(PASSWORD)
  })

  it('publishes the app only through Caddy with the Caddy overlay', async () => {
    const files = ['-f', 'docker-compose.yml', '-f', 'docker-compose.caddy.yml']
    const { stdout } = await run(
      'docker',
      ['compose', '--env-file', '/dev/null', ...files, 'config', '--format', 'json'],
      {
        cwd: `${REPO_ROOT}/deploy`,
        env: {
          POSTGRES_PASSWORD: PASSWORD,
          BETTER_AUTH_SECRET: 'secret',
          DASHBOARD_HOST: 'ci.example.com',
          SITES_HOST: 'sites.example.com',
        },
      },
    )
    const config: { services: Record<string, { image: string; ports?: { published: string }[] }> } =
      JSON.parse(stdout)
    expect(config.services['circi']?.ports ?? []).toEqual([])
    expect(config.services['caddy']).not.toHaveProperty('build')
    expect(config.services['caddy']?.ports?.map((port) => port.published)).toEqual([
      '80',
      '443',
      '443',
    ])
  })
})
