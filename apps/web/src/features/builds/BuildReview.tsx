import type { Build } from '@circi/api'
import {
  Button,
  CopyIcon,
  IconButton,
  EmptyState,
  ImagesIcon,
  Ref,
  RowMenuIcon,
  Sheet,
  TaskDoneIcon,
  Text,
  HourglassIcon,
  UserPlusIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ShortcutsDialog } from '#app/ShortcutsDialog.tsx'
import {
  commentsQuery,
  useAddComment,
  useMentionMembers,
  useSetCommentRegion,
} from '#features/builds/api/discussion.ts'
import { isActive } from '#features/builds/api/index.ts'
import { regionThreads } from '#features/regions/geometry.ts'
import { authClient } from '#lib/auth-client.ts'
import { handFocusTo } from '#lib/list-keys.ts'
import { crumbsFor, PageHeading, projectBuildsCrumb } from '#lib/PageHeading.tsx'
import { PaneHandle, paneVars } from '#lib/PaneHandle.tsx'
import { isAvailable, SHORTCUTS, useShortcutHandlers } from '#lib/shortcuts.ts'
import { usePaneWidth } from '#lib/stores/pane-store.ts'
import { toast } from '#lib/toast.ts'
import { useCopy } from '#lib/use-copy.ts'
import { useListNavigation } from '#lib/use-list-navigation.ts'
import { usePhone } from '#lib/use-phone.ts'

import { buildTitle } from './build-title.ts'
import { BuildNotices } from './BuildNotices.tsx'
import { MoreAction, PhoneBuildMore, PhoneReviewBar } from './BuildPhone.tsx'
import { BuildStateLabel } from './BuildStateLabel.tsx'
import { shotDecision, shotReview } from './diff-status.ts'
import { Viewer } from './DiffViewer.tsx'
import { useIgnoreMode } from './ignore-mode.tsx'
import { IssueAction } from './IssueAction.tsx'
import { SnapshotIssues } from './LinkedIssues.tsx'
import { usePreloadShots } from './preload-shots.ts'
import { apiSide, draftOf, type RegionDraft } from './region-draft.ts'
import { RequestReviewPicker } from './RequestReviewPicker.tsx'
import { isReviewable, neighbour, nextToReview, reviewProgress } from './review-model.ts'
import { ReviewActions, ReviewRejectDialog, useReviewControls } from './ReviewActions.tsx'
import { ReviewSidebar, type SidebarTab } from './ReviewSidebar.tsx'
import { ReviewTarget } from './ReviewTarget.tsx'
import { ROUTE, type ViewMode } from './search.ts'
import { useShotLinks } from './shot-links.ts'
import { ShotList } from './ShotList.tsx'
import { commentCount, threadCounts } from './timeline.ts'
import { useBuildShots } from './use-build-shots.ts'
import { useLinkedComment } from './use-linked-comment.ts'
import { useShotMenu } from './use-shot-menu.ts'
import { Watchers } from './Watchers.tsx'

import page from './BuildPage.module.css'
import styles from './BuildReview.module.css'

/**
 * The build review screen: the header with the decision,
 * a strip of context, then the screenshot list (240px, its own scroll) beside the viewer.
 */
export function BuildReview({ data, designEnabled = false }: BuildReview.Props) {
  const railWidth = usePaneWidth('build-rail')
  const sideWidth = usePaneWidth('build-discussion')
  const { build, baseline, project } = data
  const search = useSearch({ from: ROUTE })
  const navigate = useNavigate({ from: ROUTE })
  const mode: ViewMode = search.mode ?? 'side'
  const active = isActive(build.status)
  const [helpOpen, setHelpOpen] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [tab, setTab] = useState<SidebarTab>(search.sidebar ?? 'details')
  // The region selected on an image and not yet sent: it belongs to one snapshot and one side.
  const [draft, setDraft] = useState<RegionDraft | null>(null)
  const [draftKey, setDraftKey] = useState(0)
  const [focusedComment, setFocusedComment] = useState<string | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  // A phone has no room for the list or the discussion beside the viewer: they are sheets, opened
  // from the bar at the bottom (the screenshot list, Comments) and its More sheet.
  const phone = usePhone()
  const [shotsOpen, setShotsOpen] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const { copy } = useCopy()

  const { groups, ordered, selected, handovers, choose, act } = useBuildShots(data)
  const selectedGroup = groups.find((g) => selected && g.items.includes(selected))?.kind
  const addComment = useAddComment(project.workspaceSlug, project.slug, build.number)
  const setRegion = useSetCommentRegion(project.workspaceSlug, project.slug, build.number)
  const ignore = useIgnoreMode(project.workspaceSlug, project.slug, selected)
  const members = useMentionMembers(project.workspaceSlug, project.slug)
  const { data: session } = authClient.useSession()
  // Another screenshot has none of this one's regions: the selection and its unsent text go.
  if (draft && draftOf(draft, selected?.id) === null) setDraft(null)

  // What the person opened or closed; a group they haven't touched has its default (`g.open`).
  const [open, setOpen] = useState<Record<string, boolean>>({})
  // Choosing a screenshot (or j / k reaching one) opens its group, so a selection is never hidden.
  const [openedFor, setOpenedFor] = useState<string | undefined>(undefined)
  if (selected?.id !== openedFor) {
    setOpenedFor(selected?.id)
    const selectedOpen =
      open[selectedGroup ?? ''] ?? groups.find((g) => g.kind === selectedGroup)?.open
    if (selectedGroup && selectedOpen === false) setOpen({ ...open, [selectedGroup]: true })
  }

  const goToShot = (shot: Build.DiffItem | undefined) => {
    if (shot) choose(shot.name)
  }
  const { links, open: openShot } = useShotLinks()
  // The same function between renders, for the rows. On a phone the list is a sheet over the viewer.
  const openRow = useCallback(
    (shot: Build.DiffItem) => {
      openShot(shot)
      setShotsOpen(false)
    },
    [openShot],
  )
  // Approving one screenshot moves on to the next that still needs review; with none left the
  // selection stays (the build is then approved as a whole).
  const review = useReviewControls(data, selected, handovers, (approved) => {
    const following = nextToReview(ordered, approved, build.reviewStatus)
    goToShot(following)
    // The focus goes along if it was on the approved row.
    if (following && document.activeElement?.closest('[data-row-id]')) {
      handFocusTo(document, following.id)
    }
  })
  const previous = neighbour(ordered, selected, -1)
  const next = neighbour(ordered, selected, 1)
  const hasPrevious = selected !== undefined && previous !== selected
  const hasNext = selected !== undefined && next !== selected
  // The neighbors' images load in the background, so j and k show them at once.
  usePreloadShots(ordered, selected)

  // J / K select the next or previous screenshot and move focus to its row with it.
  const { ref: listRef } = useListNavigation({
    items: ordered,
    getId: (d) => d.id,
    selectedId: selected?.id,
    onSelect: goToShot,
    // A collapsed group is one stop for J / K (its header): Enter or Right opens it.
    groups: groups.map((g) => ({
      id: g.kind,
      items: g.items,
      collapsed: !(open[g.kind] ?? g.open),
    })),
  })

  const comments = useQuery(commentsQuery(project.workspaceSlug, project.slug, build.number))
  const threads = useMemo(() => threadCounts(comments.data?.comments ?? []), [comments.data])
  const pinned = selected ? regionThreads(comments.data?.comments ?? [], selected.name) : []

  useLinkedComment({
    linked: search.comment,
    comments: comments.data?.comments,
    ordered,
    onThread: (id) => {
      setTab('comments')
      setFocusedComment(id)
      if (phone) setCommentsOpen(true)
    },
  })

  // C: open the Comments tab and put the cursor in its field once it is on screen.
  const [wantsComposer, setWantsComposer] = useState(0)
  useEffect(() => {
    if (wantsComposer > 0) composer.current?.focus()
  }, [wantsComposer])
  const openComposer = () => {
    setTab('comments')
    setCommentsOpen(true)
    setWantsComposer((n) => n + 1)
  }

  useShortcutHandlers({
    mode: (action) => {
      const shortcut = SHORTCUTS.find(
        (s) => s.action.type === 'mode' && s.action.mode === action.mode,
      )
      if (shortcut && !isAvailable(shortcut, designEnabled)) return
      void navigate({ search: (prev) => ({ ...prev, mode: action.mode }), replace: true })
    },
    approve: () => act(review.approve),
    approveAll: review.approveAll,
    reject: () => act(review.askReject),
    requestReview: () => setRequesting(true),
    comment: openComposer,
    help: () => setHelpOpen(true),
  })

  // Keep the selected row in view in the list's own scroll when j / k (or the buttons) move on.
  const selectedId = selected?.id
  const scrolledFor = useRef(selectedId)
  useEffect(() => {
    if (scrolledFor.current === selectedId) return
    scrolledFor.current = selectedId
    document
      .querySelector('nav[aria-label="Screenshots"] [data-selected]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, scrolledFor])

  const hasBaseline = baseline !== null
  const buildReview = shotReview(build)
  const progress = reviewProgress(data.diffs, buildReview)
  const shotMenu = useShotMenu(project, review, links)

  const shotList = (
    <nav ref={listRef} aria-label="Screenshots" className={phone ? styles.sheetList : page['list']}>
      {progress.total > 0 && isReviewable(build) ? (
        <Text variant="small" tone="secondary" as="p" className={styles.progress}>
          {progress.reviewed} of {progress.total} reviewed
        </Text>
      ) : null}
      <ShotList
        groups={groups}
        isOpen={(g) => open[g.kind] ?? g.open}
        onOpenChange={(g, expanded) => setOpen({ ...open, [g.kind]: expanded })}
        selectedId={selected?.id}
        isDefault={!ordered.some((d) => d.name === search.shot)}
        review={buildReview}
        threads={threads}
        links={links}
        onOpen={openRow}
        menu={shotMenu}
      />
    </nav>
  )

  const discussion = (
    <ReviewSidebar
      data={data}
      tab={tab}
      onTab={setTab}
      snapshotName={selected?.name ?? null}
      focusedId={focusedComment}
      composerRef={composer}
      onOpenComment={(id) => {
        setTab('comments')
        setFocusedComment(id)
      }}
      onShowSnapshot={(name, id) => {
        void navigate({ search: (prev) => ({ ...prev, shot: name }), replace: true })
        setFocusedComment(id)
      }}
    />
  )

  return (
    <div className={page['page']}>
      <ReviewRejectDialog review={review} />
      <PageHeading
        crumbs={crumbsFor(
          {
            workspace: { slug: project.workspaceSlug, name: project.workspaceName },
            project: { slug: project.slug, name: project.name },
          },
          [projectBuildsCrumb(project.workspaceSlug, project.slug)],
        )}
        title={buildTitle(build.number, build.name)}
        actions={
          phone ? (
            <IconButton
              label="More actions"
              aria-haspopup="dialog"
              onClick={() => setMoreOpen(true)}
            >
              <RowMenuIcon />
            </IconButton>
          ) : (
            <>
              <IssueAction data={data} snapshotName={selected?.name ?? null} />
              <RequestReviewPicker
                open={requesting}
                onOpenChange={setRequesting}
                trigger={<Button variant="ghost">Request review</Button>}
                workspace={project.workspaceSlug}
                project={project.slug}
                projectName={project.name}
                number={build.number}
              />
              {isReviewable(build) ? <ReviewActions review={review} /> : null}
            </>
          )
        }
        statusOwnRow
        status={
          // On a phone too: a line of its own under the branch.
          <>
            <BuildStateLabel build={build} hasBaseline={hasBaseline} />
            <ReviewTarget target={data.reviewTarget} />
            <Watchers watchers={data.watchers} />
          </>
        }
        after={build.branch ? <Ref value={build.branch} label="branch name" /> : null}
        afterOwnRow
      />

      <BuildNotices data={data} error={review.error} className={page['context']} />

      {build.status === 'expired' ? (
        <EmptyState icon={<HourglassIcon />} title="This build has expired">
          Its screenshots were deleted under the project's retention policy.
        </EmptyState>
      ) : ordered.length === 0 ? (
        active ? null : (
          <EmptyState icon={<ImagesIcon />} title="No screenshots in this build">
            The upload contained no PNG files.
          </EmptyState>
        )
      ) : (
        <div
          className={page['body']}
          data-phone={phone ? '' : undefined}
          style={paneVars({
            '--circi-rail-width': ['build-rail', railWidth],
            '--circi-side-width': ['build-discussion', sideWidth],
          })}
        >
          {phone ? null : shotList}
          {selected && selectedGroup ? (
            <Viewer
              diff={selected}
              kind={selectedGroup}
              review={shotDecision(selected, buildReview)}
              mode={mode}
              onMode={(m) =>
                void navigate({ search: (prev) => ({ ...prev, mode: m }), replace: true })
              }
              onPrevious={hasPrevious ? () => goToShot(previous) : undefined}
              onNext={hasNext ? () => goToShot(next) : undefined}
              onHelp={() => setHelpOpen(true)}
              designEnabled={designEnabled}
              {...(ignore ? { ignore } : {})}
              issues={
                <SnapshotIssues
                  workspace={project.workspaceSlug}
                  project={project.slug}
                  number={build.number}
                  snapshotName={selected.name}
                />
              }
              regions={{
                threads: pinned.flatMap((c, i) =>
                  c.region
                    ? [
                        {
                          id: c.id,
                          number: i + 1,
                          region: c.region,
                          side: c.regionSide,
                          adjustable: c.mine,
                        },
                      ]
                    : [],
                ),
                focusedId: focusedComment,
                draft,
                draftKey,
                onDraw: (side, region) => {
                  addComment.reset()
                  setDraftKey((k) => k + 1)
                  setDraft({ shotId: selected.id, side, region })
                },
                onAdjustDraft: (region) => setDraft(draft && { ...draft, region }),
                onAdjust: (id, region) =>
                  setRegion
                    .mutateAsync({ id, region })
                    .then(() => toast('Region saved'))
                    .catch(() => undefined),
                error: setRegion.error?.message,
                onMarker: (id) => {
                  setTab('comments')
                  setFocusedComment(id)
                  if (phone) setCommentsOpen(true)
                },
                composer: {
                  onSend: (body) => {
                    if (!draft) return
                    addComment.mutate(
                      {
                        body,
                        snapshotName: selected.name,
                        region: draft.region,
                        regionSide: apiSide(draft.side),
                      },
                      {
                        onSuccess: () => {
                          setDraft(null)
                          toast('Comment added')
                        },
                      },
                    )
                  },
                  onCancel: () => {
                    addComment.reset()
                    setDraft(null)
                  },
                  author: session?.user
                    ? { ...session.user, image: session.user.image ?? null }
                    : undefined,
                  members,
                  sending: addComment.isPending,
                  error: addComment.error?.message,
                },
              }}
            />
          ) : null}
          {phone ? null : (
            <>
              <PaneHandle
                pane="build-rail"
                cssVar="--circi-rail-width"
                at="var(--circi-rail-width)"
              />
              <PaneHandle
                pane="build-discussion"
                edge="start"
                cssVar="--circi-side-width"
                at="calc(100% - var(--circi-side-width))"
              />
            </>
          )}
          {phone ? null : discussion}
        </div>
      )}
      {phone && ordered.length > 0 ? (
        <>
          <PhoneReviewBar
            review={review}
            reviewable={isReviewable(build)}
            position={`${
              Math.max(
                ordered.findIndex((d) => d.id === selected?.id),
                0,
              ) + 1
            } / ${ordered.length}`}
            comments={commentCount(comments.data?.comments ?? [])}
            onShots={() => setShotsOpen(true)}
            onComments={() => {
              setTab('comments')
              setCommentsOpen(true)
            }}
          />
          <Sheet open={shotsOpen} onOpenChange={setShotsOpen} title="Screenshots" size="tall">
            {shotList}
          </Sheet>
          <Sheet open={commentsOpen} onOpenChange={setCommentsOpen} title="Comments" size="tall">
            {discussion}
          </Sheet>
        </>
      ) : null}
      {phone ? (
        <PhoneBuildMore open={moreOpen} onOpenChange={setMoreOpen}>
          {isReviewable(build) && review.canApproveAll ? (
            <MoreAction
              icon={<TaskDoneIcon />}
              onClick={() => {
                setMoreOpen(false)
                review.approveAll()
              }}
            >
              Approve all
            </MoreAction>
          ) : null}
          <RequestReviewPicker
            open={requesting}
            onOpenChange={setRequesting}
            trigger={<MoreAction icon={<UserPlusIcon />}>Request review</MoreAction>}
            workspace={project.workspaceSlug}
            project={project.slug}
            projectName={project.name}
            number={build.number}
          />
          <MoreAction
            icon={<CopyIcon />}
            onClick={() => {
              setMoreOpen(false)
              void copy(window.location.href, 'Link')
            }}
          >
            Copy link
          </MoreAction>
        </PhoneBuildMore>
      ) : null}
      <ShortcutsDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        designEnabled={designEnabled}
        imageDrag
      />
    </div>
  )
}

export namespace BuildReview {
  export interface Props {
    data: Build.Detail
    /** Offers the Design compare mode (key 5); false until the Figma integration lands (Phase D). */
    designEnabled?: boolean
  }
}
