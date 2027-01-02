import type { Build } from '@circi/api'
import { Button, CloseIcon, IconButton, PaneDrawer, ScanIcon, SegmentedControl } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import type { KeyboardEvent, ReactNode, Ref } from 'react'

import { ActivityTab } from '#features/builds/ActivityTab.tsx'
import { activityQuery, useAddComment, useMentionMembers } from '#features/builds/api/discussion.ts'
import { BuildSection, PeopleSection, PhoneFacts } from '#features/builds/BuildDetails.tsx'
import { CommentThreads } from '#features/builds/CommentsTab.tsx'
import { Composer } from '#features/builds/Composer.tsx'
import { Decisions } from '#features/builds/DetailsTab.tsx'
import { FigmaFrameChip } from '#features/builds/FigmaFrameChip.tsx'
import { LinkedIssues, SnapshotIssues } from '#features/builds/LinkedIssues.tsx'
import { apiSide, type RegionDraft } from '#features/builds/region-draft.ts'
import { formatPercent, openReviewRequests } from '#features/builds/review-model.ts'
import { ScreenshotHistory } from '#features/builds/ScreenshotHistory.tsx'
import { authClient } from '#lib/auth-client.ts'
import { useNow } from '#lib/RelativeTime.tsx'
import { toast } from '#lib/toast.ts'

import { Hint } from './Dock.tsx'
import { imageSize } from './stage-model.ts'

import styles from './ReviewDrawer.module.css'

export type DrawerTab = 'details' | 'comments' | 'activity'
const isDrawerTab = (value: string): value is DrawerTab =>
  value === 'details' || value === 'comments' || value === 'activity'

/** The build's facts, comments and history beside the screenshot they are about. */
export function ReviewDrawer(props: ReviewDrawer.Props) {
  const { data, tab, comments } = props
  const { project, build } = data
  const at = { workspace: project.workspaceSlug, project: project.slug, number: build.number }
  return (
    <PaneDrawer
      open
      focusOnOpen={false}
      onClose={props.onClose}
      title={{ details: 'Details', comments: 'Comments', activity: 'Activity' }[tab]}
      tabs={
        <SegmentedControl
          label="Drawer"
          value={tab}
          onChange={(next) => {
            if (isDrawerTab(next)) props.onTab(next)
          }}
          options={[
            { value: 'details', label: 'Details' },
            { value: 'comments', label: <Counted text="Comments" count={comments} /> },
            { value: 'activity', label: 'Activity' },
          ]}
        />
      }
      footer={tab === 'comments' ? props.composer : undefined}
    >
      <div className={styles.body}>
        {tab === 'details' ? (
          <Details {...props} />
        ) : tab === 'comments' ? (
          <CommentThreads
            {...at}
            named
            focusedId={props.focusedId}
            onShowSnapshot={props.onShowSnapshot}
            empty="Write one below, or drag on the screenshot to pin it to a spot."
          />
        ) : (
          <ActivityTab {...at} onOpenComment={props.onOpenComment} />
        )}
      </div>
    </PaneDrawer>
  )
}

export function Counted({ text, count }: { text: string; count: number }) {
  return (
    <>
      {text}
      {count > 0 ? <span className={styles.count}>{count}</span> : null}
    </>
  )
}

function Details({ data, shot, ignorePanel, ignored }: ReviewDrawer.Props) {
  const { project, build } = data
  const now = useNow()
  const { data: session } = authClient.useSession()
  const { data: activity } = useQuery(
    activityQuery(project.workspaceSlug, project.slug, build.number),
  )
  const image = shot?.head ?? shot?.base
  const areas = shot?.changedAreas?.length ?? 0
  const size = image?.width ? imageSize(image) : undefined
  return (
    <>
      {ignorePanel}
      <BuildSection data={data} />
      <PhoneFacts
        data={data}
        now={now}
        watching={data.watchers.some((w) => w.id === session?.user.id)}
      />
      {shot ? (
        <section aria-label="Screenshot">
          <h3 className={styles.heading}>{shot.name}</h3>
          <dl className={styles.facts}>
            {size ? (
              <>
                <dt>Size</dt>
                <dd>
                  {size.width} × {size.height}
                </dd>
              </>
            ) : null}
            {shot.status === 'changed' && shot.score !== null ? (
              <>
                <dt>Changed</dt>
                <dd>
                  {formatPercent(shot.score)}%
                  {areas > 0 ? ` in ${areas} ${areas === 1 ? 'area' : 'areas'}` : ''}
                </dd>
              </>
            ) : null}
            {ignored > 0 ? (
              <>
                <dt>Ignored</dt>
                <dd>
                  {ignored} {ignored === 1 ? 'region' : 'regions'}
                </dd>
              </>
            ) : null}
          </dl>
          {shot.figma ? <FigmaFrameChip frame={shot.figma} /> : null}
          <SnapshotIssues
            workspace={project.workspaceSlug}
            project={project.slug}
            number={build.number}
            snapshotName={shot.name}
          />
        </section>
      ) : null}
      <PeopleSection requests={openReviewRequests(activity?.events ?? [])} />
      {shot ? (
        <ScreenshotHistory
          workspace={project.workspaceSlug}
          project={project.slug}
          name={shot.name}
          defaultBranch={project.defaultBranch}
        />
      ) : null}
      <LinkedIssues issues={data.issues} />
      <Decisions data={data} snapshotName={shot?.name ?? null} />
    </>
  )
}

/** What a comment being written is about: the screenshot it was started on, and a spot on it. */
export interface CommentTarget {
  name: string
  draft: RegionDraft | null
}

/**
 * The field for a new comment. It is about `target`, which is held from the first letter: moving to
 * another screenshot never moves the comment there.
 */
export function CommentForm({ data, target, onPin, onUnpin, onLeave, ...rest }: CommentForm.Props) {
  const { project, build } = data
  const members = useMentionMembers(project.workspaceSlug, project.slug)
  const add = useAddComment(project.workspaceSlug, project.slug, build.number)
  return (
    // Escape leaves the field and keeps the text: it doesn't close what the field is in.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={styles.form}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        if (target?.draft) onUnpin()
        else onLeave()
      }}
    >
      <Composer
        label="Comment"
        submitLabel="Comment"
        submitVariant="secondary"
        initial={rest.text}
        onText={rest.onText}
        inputRef={rest.fieldRef}
        members={members}
        pending={add.isPending}
        error={add.error?.message}
        placeholder={
          target
            ? target.draft
              ? `Comment on this spot in ${target.name}`
              : `Comment on ${target.name}`
            : 'Comment on this build'
        }
        context={
          target?.draft ? (
            <span className={styles.pinned}>
              <ScanIcon size={14} />
              Pinned to a region of {target.name}
              <IconButton label="Remove the region" onClick={onUnpin}>
                <CloseIcon size={12} />
              </IconButton>
            </span>
          ) : rest.text && target ? (
            <span className={styles.pinned}>On {target.name}</span>
          ) : undefined
        }
        before={
          onPin && !target?.draft ? (
            <Hint text="Or drag on the screenshot" keys="P">
              <Button size="sm" variant="ghost" onClick={onPin}>
                <ScanIcon size={14} />
                Pin to a spot
              </Button>
            </Hint>
          ) : null
        }
        onSubmit={(body, clear) =>
          add.mutate(
            {
              body,
              ...(target ? { snapshotName: target.name } : {}),
              ...(target?.draft
                ? { region: target.draft.region, regionSide: apiSide(target.draft.side) }
                : {}),
            },
            {
              onSuccess: () => {
                clear()
                onUnpin()
                toast('Comment added')
              },
            },
          )
        }
      />
    </div>
  )
}

export namespace CommentForm {
  export interface Props {
    data: Build.Detail
    /** Undefined: the build as a whole. */
    target: CommentTarget | undefined
    /** Starts placing a region; absent where there is no image to place it on. */
    onPin?: (() => void) | undefined
    onUnpin: () => void
    /** Escape in the field. */
    onLeave: () => void
    /** What was typed before the field was last closed. */
    text: string
    /** Must be the same function between renders. */
    onText: (text: string) => void
    fieldRef: Ref<HTMLTextAreaElement>
  }
}

export namespace ReviewDrawer {
  export interface Props {
    data: Build.Detail
    shot: Build.DiffItem | undefined
    tab: DrawerTab
    onTab: (tab: DrawerTab) => void
    onClose: () => void
    /** How many comments the build has. */
    comments: number
    focusedId: string | null
    onShowSnapshot: (name: string, commentId: string) => void
    onOpenComment: (commentId: string) => void
    composer: ReactNode
    /** The ignore regions of the screenshot, while they are being drawn. */
    ignorePanel: ReactNode
    /** How many it has. */
    ignored: number
  }
}
