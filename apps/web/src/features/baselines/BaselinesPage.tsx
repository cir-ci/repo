import type { Baseline, Flaky } from '@circi/api'
import { flakyReasonText } from '@circi/core'
import {
  Badge,
  ContextMenu,
  EmptyState,
  ImagesIcon,
  ListGroup,
  ListRow,
  NoResults,
  StatusIcon,
  Text,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useParams, useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import { fileUrl } from '#features/builds/api/index.ts'
import { flakyQuery, ignoreRegionsQuery } from '#features/projects/api/index.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { ProjectTabsRow } from '#features/projects/ProjectTabs.tsx'
import { triageQuery, wakesText } from '#features/triage/api.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { Age } from '#lib/RelativeTime.tsx'
import { copyText, copyLinkItem, menuEntries, openInNewTabItem } from '#lib/row-menu.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useListNavigation } from '#lib/use-list-navigation.ts'

import {
  baselineId,
  baselinesQuery,
  filterBaselines,
  flattenGroups,
  groupBaselines,
} from './api.ts'
import { baselineLink } from './links.ts'
import { ROUTE } from './routes.ts'

import styles from './BaselinesPage.module.css'

export function BaselinesPage() {
  const { workspace, project } = useParams({ from: ROUTE })
  const names = useCrumbNames(workspace, project)
  useDocumentTitle('Baselines', project)
  const clientLink = useClientLink()
  const router = useRouter()
  const query = useQuery(baselinesQuery(workspace, project))
  const { data } = query
  const flaky = useQuery(flakyQuery(workspace, project))
  // A flaky screenshot whose triage item is asleep says so on its chip.
  const triage = useQuery(triageQuery(workspace, project))
  const [now] = useState(() => Date.now())
  const snoozedOf = new Map(
    (triage.data?.items ?? [])
      .filter((i) => i.kind === 'flaky' && i.snoozed && i.snapshotName !== null)
      .map((i) => [i.snapshotName, wakesText(i, now) ?? 'for now']),
  )
  const flakyOf = new Map((flaky.data?.flaky ?? []).map((f) => [f.name, f.reason]))
  // Marks only for exceptions: flaky ones and ones with ignore regions.
  const regions = useQuery(ignoreRegionsQuery(workspace, project))
  const ignoredOf = new Map<string, number>()
  for (const r of regions.data?.regions ?? [])
    ignoredOf.set(r.name, (ignoredOf.get(r.name) ?? 0) + 1)
  const [filter, setFilter] = useFindParam()
  const [selectedId, setSelectedId] = useState<string>()

  const openBuild = (number: number) =>
    void router.navigate({
      to: '/$workspace/$project/builds/$number',
      params: { workspace, project, number: String(number) },
    })
  /** A row's right-click menu: what its address, its build chip and its flaky chip open. */
  const rowMenu = (item: Baseline.Item, href: string) =>
    menuEntries([
      {
        label: 'Open',
        onSelect: () => void router.navigate(baselineLink(workspace, project, item.name)),
      },
      { label: `Open build #${item.buildNumber}`, onSelect: () => openBuild(item.buildNumber) },
      flakyOf.has(item.name) && {
        label: 'Open in Triage',
        onSelect: () =>
          void router.navigate({ href: triageItemHref(workspace, project, item.name) }),
      },
      openInNewTabItem(href),
      copyLinkItem(href),
      { label: 'Copy name', onSelect: () => void copyText(item.name, 'Name') },
    ])

  const all = data?.baselines ?? []
  const groups = groupBaselines(filterBaselines(all, filter))
  const items = flattenGroups(groups)

  const { listRef, rowProps } = useListNavigation({
    items,
    getId: baselineId,
    selectedId,
    onSelect: (i: Baseline.Item) => setSelectedId(baselineId(i)),
  })

  return (
    <>
      <PageHeading
        crumbs={crumbsFor(names)}
        title="Baselines"
        after={
          data && all.length > 0 ? (
            <Text variant="small" tone="tertiary" role="status">
              {items.length} on {data.project.defaultBranch}
            </Text>
          ) : null
        }
        find={
          <FindField
            noun="baselines"
            value={filter}
            onChange={setFilter}
            disabled={!data || all.length === 0}
          />
        }
      />
      <ProjectTabsRow workspace={workspace} project={project} current="baselines" />
      <div className={styles.page}>
        <QueryBoundary
          query={query}
          announce="Loading baselines"
          notFound="Project not found"
          rows={4}
        >
          {(loaded) =>
            all.length === 0 ? (
              <div className={styles.empty}>
                <EmptyState icon={<ImagesIcon />} title="No baselines yet">
                  Once a build of {loaded.project.defaultBranch} finishes, its screenshots become
                  the baselines.
                </EmptyState>
              </div>
            ) : (
              <>
                {items.length === 0 ? (
                  <div className={styles.empty}>
                    <NoResults noun="baseline" query={filter} onClear={() => setFilter('')} />
                  </div>
                ) : (
                  <div className={styles.groups} ref={listRef}>
                    {groups.map((group) => {
                      const title = group.prefix ?? 'Ungrouped'
                      const id = `baselines-${group.prefix ?? '(ungrouped)'}`
                      return (
                        <section key={id} aria-labelledby={id}>
                          <ListGroup id={id} label={title} count={group.items.length} />
                          <ul className={styles.list}>
                            {group.items.map((item) => (
                              <li key={baselineId(item)} {...rowProps(baselineId(item))}>
                                <ContextMenu
                                  items={rowMenu(
                                    item,
                                    clientLink(baselineLink(workspace, project, item.name)).href,
                                  )}
                                >
                                  <ListRow
                                    selected={baselineId(item) === selectedId}
                                    {...clientLink(baselineLink(workspace, project, item.name))}
                                    leading={
                                      <span className={styles.thumb}>
                                        {item.thumbnailSha256 ? (
                                          <img
                                            src={fileUrl(item.thumbnailSha256)}
                                            alt=""
                                            loading="lazy"
                                          />
                                        ) : null}
                                      </span>
                                    }
                                    title={
                                      <>
                                        {item.name}
                                        {item.buildName === 'default' ? null : (
                                          <span className={styles.buildName}>
                                            {' '}
                                            · {item.buildName}
                                          </span>
                                        )}
                                      </>
                                    }
                                    subtitle={`Build #${item.buildNumber}`}
                                    action={{
                                      label: `Open build #${item.buildNumber} ↗`,
                                      onAction: () =>
                                        void router.navigate({
                                          to: '/$workspace/$project/builds/$number',
                                          params: {
                                            workspace,
                                            project,
                                            number: String(item.buildNumber),
                                          },
                                        }),
                                    }}
                                    trailing={
                                      <>
                                        {ignoredOf.has(item.name) ? (
                                          <Badge shape="tag">
                                            {ignoredOf.get(item.name)} ignored{' '}
                                            {ignoredOf.get(item.name) === 1 ? 'region' : 'regions'}
                                          </Badge>
                                        ) : null}
                                        {flakyOf.has(item.name) ? (
                                          <FlakyChip
                                            reason={flakyOf.get(item.name)!}
                                            snoozed={snoozedOf.get(item.name)}
                                            onOpen={() =>
                                              void router.navigate({
                                                href: triageItemHref(workspace, project, item.name),
                                              })
                                            }
                                          />
                                        ) : null}
                                        <span className={styles.age}>
                                          <Age iso={item.approvedAt} />
                                        </span>
                                      </>
                                    }
                                  />
                                </ContextMenu>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )
                    })}
                  </div>
                )}
              </>
            )
          }
        </QueryBoundary>
      </div>
    </>
  )
}

/** The Triage page with this screenshot's flaky item selected. */
const triageItemHref = (workspace: string, project: string, name: string) =>
  `/${encodeURIComponent(workspace)}/${encodeURIComponent(project)}/triage?item=${encodeURIComponent(`flaky:${name}`)}`

/**
 * A flaky screenshot's chip: the flaky glyph and why it was marked. It opens the screenshot's item
 * in Triage. Inside the row's link it can't be a link of its own, so like the row's action chip it
 * takes the click (the item is also reachable from Triage itself).
 */
function FlakyChip({
  reason,
  snoozed,
  onOpen,
}: {
  reason: Flaky.Reason
  /** When its triage item wakes ("until Mon"), if it is snoozed. */
  snoozed: string | undefined
  onOpen: () => void
}) {
  const text = flakyReasonText(reason)
  return (
    <span
      className={styles.flakyChip}
      title={`Flaky: ${text}${snoozed ? ` · snoozed ${snoozed}` : ''}. Open in Triage`}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onOpen()
      }}
    >
      <StatusIcon status="flaky" size={12} decorative />
      <span className={styles.flakyText}>{text}</span>
    </span>
  )
}
