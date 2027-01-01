import type { Integration } from '@circi/api'
import { Banner, CommandBlock, Heading, Text } from '@circi/ui'

import { copiedToast } from '#lib/toast.ts'

import { webhooksToChangeLabel } from './api/index.ts'

import styles from './Integrations.module.css'

/**
 * What an owner or admin does after the upgrade that gave each integration a webhook address of
 * its own: the repositories whose webhook still calls the old shared one (marked in the list
 * below, too), and the address and secret to put on each. Nothing once they are all changed.
 */
export function SharedWebhooks({ name, webhook, projects }: SharedWebhooks.Props) {
  const repositories = projects.flatMap((p) =>
    p.mapping?.usesSharedWebhook ? [p.mapping.name ?? p.mapping.ref] : [],
  )
  if (!webhook || repositories.length === 0) return null
  return (
    <section className={styles.section} aria-labelledby="webhooks-title">
      <Heading level="title" as="h2" id="webhooks-title">
        {webhooksToChangeLabel(repositories.length)}
      </Heading>
      <Banner tone="warning">
        This integration now has a webhook address of its own. In {name}, open the webhook of each
        repository below and put the new address{webhook.secret ? ' and secret' : ''} on it. The old
        address keeps working until you do. A repository leaves this list after its next pull
        request or /circi command.
      </Banner>
      <ul aria-label="Repositories to change">
        {repositories.map((repository) => (
          <li key={repository}>
            <Text variant="mono">{repository}</Text>
          </li>
        ))}
      </ul>
      <CommandBlock
        command={webhook.url}
        label="webhook address"
        onCopy={copiedToast('Webhook address')}
      />
      {webhook.secret ? (
        <CommandBlock
          command={webhook.secret}
          label="webhook secret"
          onCopy={copiedToast('Webhook secret')}
        />
      ) : null}
    </section>
  )
}

export namespace SharedWebhooks {
  export interface Props {
    /** The git host's name. */
    name: string
    webhook: Integration.MappingPage['webhook']
    projects: readonly Integration.MappingProject[]
  }
}
