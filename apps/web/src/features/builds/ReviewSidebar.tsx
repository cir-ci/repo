import type { Build } from '@circi/api'
import { Badge, TabList } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import type { Ref } from 'react'

import { commentsQuery } from '#features/builds/api/discussion.ts'

import { ActivityTab } from './ActivityTab.tsx'
import { CommentsTab } from './CommentsTab.tsx'
import { DetailsTab } from './DetailsTab.tsx'
import { commentCount } from './timeline.ts'

import styles from './Discussion.module.css'

export const SIDEBAR_TABS = ['details', 'activity', 'comments'] as const
export type SidebarTab = (typeof SIDEBAR_TABS)[number]

const TAB_LABEL: Record<SidebarTab, string> = {
  details: 'Details',
  activity: 'Activity',
  comments: 'Comments',
}

/** Details / Activity / Comments beside the viewer: tabs over one panel (arrow keys, Home / End). */
export function ReviewSidebar(props: ReviewSidebar.Props) {
  const { data, tab, onTab } = props
  const { project, build } = data
  const comments = useQuery(commentsQuery(project.workspaceSlug, project.slug, build.number))
  const count = commentCount(comments.data?.comments ?? [])
  const tabs = SIDEBAR_TABS.map((t) => ({
    value: t,
    label:
      t === 'comments' && count > 0 ? (
        <>
          {TAB_LABEL[t]}
          <Badge>{count}</Badge>
        </>
      ) : (
        TAB_LABEL[t]
      ),
  }))

  return (
    <aside aria-label="Build discussion" className={styles.sidebar}>
      <TabList
        label="Build sidebar"
        size="sm"
        tabs={tabs}
        value={tab}
        onChange={onTab}
        panelClassName={styles.panel}
      >
        {tab === 'details' ? (
          <DetailsTab data={data} snapshotName={props.snapshotName} />
        ) : tab === 'activity' ? (
          <ActivityTab
            workspace={project.workspaceSlug}
            project={project.slug}
            number={build.number}
            onOpenComment={props.onOpenComment}
          />
        ) : (
          <CommentsTab
            workspace={project.workspaceSlug}
            project={project.slug}
            number={build.number}
            focusedId={props.focusedId}
            composerRef={props.composerRef}
            onShowSnapshot={props.onShowSnapshot}
          />
        )}
      </TabList>
    </aside>
  )
}

export namespace ReviewSidebar {
  export interface Props {
    data: Build.Detail
    tab: SidebarTab
    onTab: (tab: SidebarTab) => void
    snapshotName: string | null
    focusedId: string | null
    composerRef: Ref<HTMLTextAreaElement>
    onOpenComment: (commentId: string) => void
    onShowSnapshot: (snapshotName: string, commentId: string) => void
  }
}
