import type { Build } from '@circi/api'
import {
  Avatar,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  DetailsIcon,
  EmptyState,
  HourglassIcon,
  IconButton,
  ImagesIcon,
  Kbd,
  Menu,
  MessageSquareIcon,
  PaneTabs,
  RowMenuIcon,
  SegmentedLinks,
  StatusIcon,
  useAnnounce,
  UserPlusIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react'

import { useShellSize } from '#app/next/use-drawer.ts'
import { ShortcutsDialog } from '#app/ShortcutsDialog.tsx'
import { ActivityTab } from '#features/builds/ActivityTab.tsx'
import { commentsQuery, useSetCommentRegion } from '#features/builds/api/discussion.ts'
import { isActive } from '#features/builds/api/index.ts'
import { screenState } from '#features/builds/build-state.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import { BuildNotices } from '#features/builds/BuildNotices.tsx'
import { BuildStateLabel } from '#features/builds/BuildStateLabel.tsx'
import { CommentThreads } from '#features/builds/CommentsTab.tsx'
import { shotDecision, shotReview } from '#features/builds/diff-status.ts'
import { useCompareKeys } from '#features/builds/DiffLayerPill.tsx'
import { useIgnoreMode } from '#features/builds/ignore-mode.tsx'
import { useIssueAction } from '#features/builds/IssueAction.tsx'
import { usePreloadShots } from '#features/builds/preload-shots.ts'
import { apiSide, type RegionSide } from '#features/builds/region-draft.ts'
import { RequestReviewPicker } from '#features/builds/RequestReviewPicker.tsx'
import {
  isReviewable,
  needsDecision,
  neighbour,
  nextToReview,
  reviewProgress,
  shotBadge,
} from '#features/builds/review-model.ts'
import { useReviewControls } from '#features/builds/ReviewActions.tsx'
import { ReviewTarget } from '#features/builds/ReviewTarget.tsx'
import { type ImageMode, ROUTE, type ViewMode } from '#features/builds/search.ts'
import { useShotLinks } from '#features/builds/shot-links.ts'
import { commentCount, threadCounts } from '#features/builds/timeline.ts'
import { useBuildShots } from '#features/builds/use-build-shots.ts'
import { useLinkedComment } from '#features/builds/use-linked-comment.ts'
import { useShotMenu } from '#features/builds/use-shot-menu.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { regionThreads } from '#features/regions/geometry.ts'
import type { Annotations } from '#features/regions/RegionLayer.tsx'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'
import { RelativeTime } from '#lib/RelativeTime.tsx'
import { copyText, menuEntries, separator } from '#lib/row-menu.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import { useNextReviewStore } from '#lib/stores/next-review-store.ts'
import { useShortcutStore } from '#lib/stores/shortcut-store.ts'
import { type ShownBuildStore, useShownBuildStore } from '#lib/stores/shown-build-store.ts'
import { useKeptUndo, useToastStore } from '#lib/stores/toast-store.ts'
import { toast } from '#lib/toast.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useFocusKept } from '#lib/use-focus-kept.ts'
import { useStable } from '#lib/use-stable.ts'

import { Dock, Hint } from './Dock.tsx'
import { DoneBar, RejectForm, SaveBar } from './OverStage.tsx'
import { PlacerBar, type Placing } from './Placer.tsx'
import {
  CommentForm,
  type CommentTarget,
  Counted,
  type DrawerTab,
  ReviewDrawer,
} from './ReviewDrawer.tsx'
import {
  canvasOf,
  fitScale,
  imageSize,
  isComparable,
  kept,
  type Placed,
  placedRegion,
  paneRoom,
  type Panes,
  seenKey,
  startPlaced,
  stepArea,
  stepFrom,
} from './stage-model.ts'
import { Stage } from './Stage.tsx'
import { Strip } from './Strip.tsx'
import { useApproval } from './use-approval.tsx'
import { useApproveBuild } from './use-approve-build.tsx'
import { useLooked } from './use-looked.ts'
import { useQueue } from './use-queue.ts'
import { useDrawerCovers, useSight } from './use-sight.ts'
import { useHoldToFlip, useRoom } from './use-stage.ts'

import styles from './NextBuildReview.module.css'

/** Below this a phone stacks the two images. */
const STACK_WIDTH = 600

/**
 * The review of a build: a strip of its screenshots, the stage where one is compared with its
 * baseline, and the decision under it. Details, comments and activity are a drawer beside them.
 *
 * Every action belongs to the screenshot it was started on: keys go through `act`, the reject form
 * and a comment being written hold their screenshot's name, and Approve all decides exactly the
 * screenshots that were seen, or confirmed.
 */
export function NextBuildReview({ data }: NextBuildReview.Props) {
  const { build, baseline, project } = data
  const search = useSearch({ from: ROUTE })
  const navigate = useNavigate({ from: ROUTE })
  const clientLink = useClientLink()
  const announce = useAnnounce()
  const names = useCrumbNames(project.workspaceSlug, project.slug)
  const phone = useShellSize() === 'phone'
  const params = {
    workspace: project.workspaceSlug,
    project: project.slug,
    number: String(build.number),
  }
  const tab = search.tab ?? 'shots'
  const onShots = tab === 'shots'
  const { names: stripNames, outlines, change: changeView } = useNextReviewStore()

  /* The screenshots, and the one on the stage. */
  const { groups, ordered, selected, handovers, choose, act } = useBuildShots(data, true)
  const buildReview = shotReview(build)
  const reviewable = isReviewable(build)
  const kind = groups.find((g) => selected && g.items.includes(selected))?.kind
  const [unchangedChoice, setUnchangedChoice] = useState<boolean>()
  const unchangedOpen =
    unchangedChoice ?? (kind === 'unchanged' || !groups.some((g) => g.kind !== 'unchanged'))
  const walk = unchangedOpen ? ordered : ordered.filter((d) => d.status !== 'unchanged')
  const previous = neighbour(walk, selected, -1)
  const next = neighbour(walk, selected, 1)
  const progress = reviewProgress(data.diffs, buildReview)
  const decisions = ordered.filter(needsDecision).map((d) => shotDecision(d, buildReview))
  usePreloadShots(ordered, selected)

  const stageRef = useRef<HTMLElement>(null)
  const focusStage = useStable(() => stageRef.current?.focus({ preventScroll: true }))
  /** After a press on a control that only changes the view, Space flips the images, not the control. */
  const afterPointer = (pointer: boolean) => {
    if (pointer) focusStage()
  }
  const show = (shot: Build.DiffItem | undefined) => {
    if (!shot || shot === selected) return
    if (shot.status === 'unchanged') setUnchangedChoice(true)
    choose(shot.name)
    if (!document.activeElement?.closest('[data-strip]'))
      announce([shot.name, shotBadge(shot)].filter(Boolean).join(', '))
  }
  const step = (by: 1 | -1) => show(by === 1 ? next : previous)

  /* Decisions. */
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const [decided, setDecided] = useState(false)
  /** Reasons typed and not saved, by screenshot: closing the form doesn't lose one. */
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>({})
  const review = useReviewControls(
    data,
    selected,
    handovers,
    (shot) => {
      setDecided(true)
      show(nextToReview(ordered, shot, build.reviewStatus))
      // Not the button: the next Space or Enter would decide a screenshot nobody has looked at.
      focusStage()
    },
    (name) => {
      // Taken back: that screenshot is the one to look at, unless the person has left the build.
      if (!here.current) return
      choose(name)
      // The message had the focus, and it is gone.
      if (document.activeElement === document.body) focusStage()
    },
    (name, reason) => setReasons((was) => ({ ...was, [name]: was[name] || reason })),
  )
  // A bar's button that did its work is gone: the keys go on working.
  useFocusKept(() => stageRef.current)

  /* The view of the stage. */
  const mode: ViewMode = search.mode ?? 'side'
  const lost = selected?.status === 'changed' ? selected.errorMessage : null
  const comparable = selected !== undefined && isComparable(selected)
  const imageMode: ImageMode = comparable && mode !== 'design' ? mode : 'side'
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  // For one screenshot: the next is never met with its baseline over it.
  const [flipped, setFlipped] = useState<string>()
  const flip = comparable && flipped === seenKey(selected)
  const [mix, setMix] = useState(30)
  const [split, setSplit] = useState(50)
  const [checkerboard, setCheckerboard] = useState(false)
  const [focusedArea, setFocusedArea] = useState<{ shot: string; index: number }>()
  const areaCount = comparable && imageMode !== 'slider' ? (selected.changedAreas?.length ?? 0) : 0
  const area =
    focusedArea && focusedArea.shot === selected?.id && focusedArea.index < areaCount
      ? focusedArea.index
      : undefined
  const focusArea = (index: number | undefined) => {
    setFocusedArea(index === undefined || !selected ? undefined : { shot: selected.id, index })
    announce(index === undefined ? 'All areas' : `Area ${index + 1} of ${areaCount}`)
  }
  const changeFlip = useStable((on: boolean) => {
    if (on === flip || (on && !comparable)) return
    setFlipped(on && selected ? seenKey(selected) : undefined)
    announce(on ? 'Showing the baseline' : 'Showing this build')
  })
  useHoldToFlip(comparable && onShots, changeFlip)
  const peeking = useCompareKeys(
    onShots && comparable && imageMode !== 'side',
    imageMode === 'slider' ? 100 - split : mix,
    imageMode === 'slider' ? (share) => setSplit(100 - share) : setMix,
  )
  const [drawer, setDrawer] = useState<DrawerTab | undefined>(
    search.sidebar === 'comments' ? 'comments' : undefined,
  )
  const drawerCovers = useDrawerCovers()
  const sight = useSight(onShots ? selected : undefined, {
    covered: drawer !== undefined && drawerCovers,
    baselineOnly: flip || (comparable && imageMode === 'slider' && split === 100 && !peeking),
  })
  /** The screenshot with the real size of images that were stored without one. */
  const sized = (image: Build.ImageRef | null | undefined) =>
    image && !(image.width && image.height) ? { ...image, ...sight.sizes[image.sha256] } : image
  const shown = selected && {
    ...selected,
    head: selected.head && { ...selected.head, ...sized(selected.head) },
    base: selected.base && { ...selected.base, ...sized(selected.base) },
  }
  const room = useRoom(stageRef, onShots && selected !== undefined)
  const panes: Panes =
    !comparable || imageMode !== 'side'
      ? 'one'
      : phone && (room?.width ?? 0) <= STACK_WIDTH
        ? 'stacked'
        : 'beside'
  const pane = room ? paneRoom(room, panes, phone) : undefined
  const canvas = canvasOf([shown?.base ?? null, shown?.head ?? null])
  const scale =
    zoom !== 'fit' ? zoom / 100 : pane ? fitScale(pane, canvas, comparable ? 2 : 1.02) : 1
  // A long page fitted to the width scrolls as a zoomed one does.
  const scrolls = zoom !== 'fit' || (pane !== undefined && canvas.height * scale > pane.height + 1)
  const changeZoom = (by: -1 | 0 | 1) =>
    setZoom(by === 0 ? (zoom === 'fit' ? 100 : 'fit') : stepFrom(scale, by))
  const looked = useLooked(onShots ? shown : undefined, {
    stageRef,
    inSight: sight.sight === 'seen',
    canvas,
    scale,
    scrolls,
    mode: `${imageMode} ${panes}`,
  })
  const setMode = (to: ViewMode) => {
    setFocusedArea(undefined)
    void navigate({
      search: (prev) => ({ ...prev, mode: to }),
      replace: true,
      resetScroll: false,
    })
  }

  /* A build without changes is approved as a whole. */
  const unchanged = useApproveBuild(data)

  /* Approving needs the screenshot in sight. */
  const { gated, approveAll, questions } = useApproval({
    data,
    shot: selected,
    review,
    sight,
    looked,
    show,
    onAll: () => setDecided(true),
    focusStage,
  })

  /* Comments, the drawer, and regions. */
  const comments = useQuery(commentsQuery(project.workspaceSlug, project.slug, build.number))
  const all = comments.data?.comments
  const count = commentCount(all ?? [])
  const threads = useMemo(() => threadCounts(all ?? []), [all])
  const pinned = selected ? regionThreads(all ?? [], selected.name) : []
  const setRegion = useSetCommentRegion(project.workspaceSlug, project.slug, build.number)
  const [hot, setHot] = useState<string | null>(null)
  useLinkedComment({
    linked: search.comment,
    comments: all,
    ordered,
    onThread: (id) => {
      setDrawer('comments')
      setHot(id)
    },
  })
  const openTab = (to: 'shots' | 'activity' | 'comments') =>
    void navigate({
      search: ({ tab: _was, ...prev }) => (to === 'shots' ? prev : { ...prev, tab: to }),
      replace: true,
    })
  const closeDrawer = () => {
    setDrawer(undefined)
    setHot(null)
    // What had the focus goes with the drawer: the stage takes it, so the keys go on working.
    focusStage()
  }
  const toggleDrawer = (to: DrawerTab) => {
    if (drawer === to) closeDrawer()
    else setDrawer(to)
  }
  const showThread = (id: string) => {
    setHot(id)
    setDrawer('comments')
    if (!onShots) openTab('shots')
  }

  const [text, setText] = useState('')
  const [buildText, setBuildText] = useState('')
  const [held, setHeld] = useState<CommentTarget>()
  const target = held ?? (selected ? { name: selected.name, draft: null } : undefined)
  // A spot on another screenshot with nothing written about it is let go.
  if (held && held.name !== selected?.name && text.trim() === '') setHeld(undefined)
  const changeText = useStable((to: string) => {
    setText(to)
    if (to.trim() === '') setHeld((was) => (was?.draft ? was : undefined))
    else if (!held && selected) setHeld({ name: selected.name, draft: null })
  })
  const changeBuildText = useStable(setBuildText)
  const field = useRef<HTMLTextAreaElement>(null)
  const [wantsField, setWantsField] = useState(0)
  useEffect(() => {
    if (wantsField > 0) field.current?.focus()
  }, [wantsField])
  const writeComment = () => {
    if (onShots) setDrawer('comments')
    setWantsField((n) => n + 1)
  }
  const draw = (side: RegionSide, region: Annotations['pending']) => {
    if (!selected || !region) return
    setHeld({ name: selected.name, draft: { shotId: selected.id, side, region } })
    writeComment()
  }

  const ignore = useIgnoreMode(project.workspaceSlug, project.slug, shown)
  const ignoring = ignore?.mode === 'ignore'
  const annotations = (side: RegionSide): Annotations | undefined => {
    const image = side === 'baseline' ? shown?.base : shown?.head
    if (!image) return undefined
    const base = {
      focusedId: null,
      drawing: false,
      onDrawingChange: () => {},
      onMarker: () => {},
      alwaysDraw: true,
    }
    if (ignore && ignoring) {
      // Regions are fractions of the image: without its size there is nothing to draw or show.
      if (!image.width || !image.height) return undefined
      const size = imageSize(image)
      return {
        ...base,
        threads: [],
        pending: ignore.pending?.side === side ? ignore.pending.region : null,
        onDraw: (region) => ignore.onDraw(side, region, size),
        ignoreRegions: {
          regions: ignore.regions,
          size,
          onAdjust: (item, region) => ignore.onAdjust(item, region, size),
        },
      }
    }
    const draft = held?.name === selected?.name ? held?.draft : null
    return {
      ...base,
      threads: pinned.flatMap((c, i) =>
        c.region && c.regionSide === apiSide(side)
          ? [{ id: c.id, number: i + 1, region: c.region, adjustable: c.mine }]
          : [],
      ),
      pending: draft?.side === side ? draft.region : null,
      onAdjustPending: (region) =>
        setHeld((was) => (was?.draft ? { ...was, draft: { ...was.draft, region } } : was)),
      onAdjust: (id, region) =>
        setRegion
          .mutateAsync({ id, region })
          .then(() => toast('Region saved'))
          .catch(() => undefined),
      focusedId: hot,
      onDraw: (region) => draw(side, region),
      onMarker: showThread,
    }
  }

  /* Placing a region with the keyboard, a finger or single clicks. */
  const [placed, setPlaced] = useState<{ shot: string; what: Placing['what']; box: Placed }>()
  const head = shown?.head
  const canPlace = onShots && head !== null && head !== undefined && selected?.status !== 'failed'
  const place = (what: Placing['what']) => {
    if (!canPlace || !selected) return
    if (imageMode === 'slider') setMode('side')
    setFocusedArea(undefined)
    setFlipped(undefined)
    // Over a narrow page the drawer would cover the picture.
    if (phone || window.innerWidth < 1200) setDrawer(undefined)
    setPlaced({ shot: selected.id, what, box: startPlaced(imageSize(head)) })
  }
  if (placed && placed.shot !== selected?.id) setPlaced(undefined)
  const placing: Placing | undefined =
    placed && head
      ? {
          what: placed.what,
          box: placed.box,
          image: imageSize(head),
          onChange: (box) => setPlaced({ ...placed, box }),
          onTap: (event, image) => {
            const at = image.getBoundingClientRect()
            const size = imageSize(head)
            const { width, height } = placed.box
            const x = ((event.clientX - at.left) / at.width) * size.width - width / 2
            const y = ((event.clientY - at.top) / at.height) * size.height - height / 2
            setPlaced({ ...placed, box: kept({ x, y, width, height }, size) })
          },
          onPlace: () => {
            const region = placedRegion(placed.box, imageSize(head))
            setPlaced(undefined)
            if (placed.what === 'ignore') {
              ignore?.onDraw('build', region, imageSize(head))
              focusStage()
            } else draw('build', region)
          },
          onCancel: () => {
            setPlaced(undefined)
            focusStage()
          },
        }
      : undefined

  // Meanwhile no letter is a shortcut, wherever the focus is: J would end it, and A decide.
  const isPlacing = placing !== undefined
  useEffect(() => {
    if (!isPlacing) return undefined
    const { setHeld: hold } = useShortcutStore.getState()
    hold('placing', true)
    return () => hold('placing', false)
  }, [isPlacing])

  /* The rest of the page. */
  const queue = useQueue(data)
  const [requesting, setRequesting] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const issue = useIssueAction({ data, snapshotName: selected?.name ?? null })
  const { links } = useShotLinks()
  const shotMenu = useShotMenu(project, gated, links)
  const openShot = useStable((shot: Build.DiffItem, pointer: boolean) => {
    show(shot)
    afterPointer(pointer)
  })
  const cancelReject = () => {
    review.cancelReject()
    focusStage()
  }
  const decision = selected ? shotDecision(selected, buildReview) : 'pending'
  const made = useKeptUndo(
    `${project.workspaceSlug}/${project.slug}/${build.number}`,
    selected?.name,
    decision,
  )
  const undo = made && {
    count: made.names.length,
    run: () => {
      void useToastStore.getState().undo(made.id)
      focusStage()
    },
  }
  // Back to where it was opened from: Reviews, or the project's builds.
  const close = () =>
    void navigate(queue?.from ? { href: queue.from } : { to: '/$workspace/$project', params })

  // The command menu decides by the same rules as the keys.
  const fromMenu = useStable(
    (what: keyof ShownBuildStore.Page, { detail, shot }: ShownBuildStore.Shown) => {
      if (what === 'approveAll') {
        if (unchanged.possible) unchanged.ask(detail)
        else approveAll(detail.diffs)
      } else if (shot && !onShots) {
        // As the keys: only what is in sight is decided on.
        toast(`Open Screenshots first, then ${what} ${shot.name}`)
      } else if (shot) {
        if (what === 'approve') gated.approveFor(shot)
        else gated.askRejectFor(shot)
      }
    },
  )
  useEffect(() => {
    const page: ShownBuildStore.Page = {
      approve: (as) => fromMenu('approve', as),
      approveAll: (as) => fromMenu('approveAll', as),
      reject: (as) => fromMenu('reject', as),
    }
    useShownBuildStore.setState({ page })
    return () => useShownBuildStore.setState((s) => (s.page === page ? { page: undefined } : s))
  }, [fromMenu])

  useShortcutHandlers({
    next: () => (onShots ? step(1) : false),
    previous: () => (onShots ? step(-1) : false),
    approve: () => (onShots ? act(gated.approve) : false),
    approveAll: () => (unchanged.possible ? unchanged.ask() : approveAll()),
    reject: () => (onShots ? act(gated.askReject) : false),
    requestReview: () => setRequesting(true),
    comment: writeComment,
    help: () => setHelpOpen(true),
    mode: (action) => {
      if (!onShots || !comparable || action.mode === 'design') return false
      setMode(action.mode)
      return undefined
    },
    changedArea: ({ delta }) => {
      if (!onShots || areaCount === 0) return false
      focusArea(stepArea(area, areaCount, delta))
      return undefined
    },
    zoom: ({ step: by }) => (onShots ? changeZoom(by) : false),
    outlineAreas: () => changeView({ outlines: !outlines }),
    pinComment: () => place('comment'),
    details: () => (onShots ? toggleDrawer('details') : false),
    queueStep: ({ delta }) => {
      const to = delta === 1 ? queue?.next : queue?.previous
      if (to) queue?.open(to)
    },
  })

  // Escape goes back one step at a time, and last to the list it was opened from.
  const onEscape = useStable(() => {
    if (placing) {
      useShortcutStore.getState().noteEscape()
      placing.onCancel()
    } else if (review.rejecting) cancelReject()
    else if (held?.draft) setHeld(text.trim() === '' ? undefined : { ...held, draft: null })
    else if (area !== undefined) focusArea(undefined)
    else if (drawer && onShots) closeDrawer()
    else if (!onShots) openTab('shots')
    else close()
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const on = event.target instanceof Element ? event.target : null
      // A menu, a dialog or a field answers its own Escape.
      if (on?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], input, textarea'))
        return
      if (document.querySelector('[role="menu"], [role="alertdialog"], [aria-modal="true"]')) return
      onEscape()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onEscape])

  const failedBuild = build.status === 'error' && ordered.length === 0
  const undecided = review.undecidedCount
  const author = build.author ? (build.author.name ?? build.author.login) : undefined
  const baselineFrom = baseline
    ? `#${baseline.number}${baseline.branch ? ` on ${baseline.branch}` : ''}`
    : undefined
  const replaced = data.replacedBy ? (
    <a
      className={styles.replaced}
      {...clientLink({
        to: ROUTE,
        params: { ...params, number: String(data.replacedBy.number) },
      })}
    >
      Replaced by #{data.replacedBy.number}
    </a>
  ) : null
  const tabLink = (to: 'activity' | 'comments' | undefined) => {
    const { tab: _was, ...rest } = search
    return clientLink({ to: ROUTE, params, search: to ? { ...rest, tab: to } : rest })
  }

  return (
    <div className={styles.root} data-toasts="top">
      <PageHeading
        titleMayTruncate
        crumbs={crumbsFor(names)}
        title={buildHeading(build.number, build.title)}
        after={
          <span className={styles.state}>
            {phone && queue ? (
              // Beside the queue's buttons a phone has no room for the word.
              <StatusIcon {...screenState(build, baseline !== null)} size={16} />
            ) : (
              <BuildStateLabel build={build} hasBaseline={baseline !== null} />
            )}
            <Menu
              align="start"
              trigger={
                <IconButton label="More actions">
                  <RowMenuIcon />
                </IconButton>
              }
              items={menuEntries([
                {
                  label: 'Copy link',
                  shortcut: '⌘⇧C',
                  onSelect: () => void copyText(window.location.href, 'Link'),
                },
                build.branch !== null && {
                  label: 'Copy branch name',
                  onSelect: () => void copyText(build.branch ?? '', 'Branch'),
                },
                issue.ask && { label: 'Create issue', onSelect: issue.ask },
                unchanged.possible && {
                  label: 'Approve build',
                  shortcut: '⇧A',
                  onSelect: unchanged.ask,
                },
                undecided > 0 && {
                  label: undecided > 1 ? `Approve all ${undecided}` : 'Approve all',
                  shortcut: '⇧A',
                  onSelect: approveAll,
                },
                onShots && {
                  label: 'Details',
                  shortcut: 'I',
                  onSelect: () => setDrawer('details'),
                },
                canPlace && separator,
                canPlace && {
                  label: 'Pin a comment to a spot',
                  shortcut: 'P',
                  onSelect: () => place('comment'),
                },
                canPlace && {
                  label: zoom === 'fit' ? 'Zoom to 100%' : 'Zoom to fit',
                  shortcut: 'Z',
                  onSelect: () => changeZoom(0),
                },
                canPlace && {
                  label: 'Zoom in',
                  shortcut: '+',
                  onSelect: () => changeZoom(1),
                },
                canPlace && {
                  label: 'Zoom out',
                  shortcut: '−',
                  onSelect: () => changeZoom(-1),
                },
                onShots &&
                  areaCount > 0 && {
                    label: 'Next changed area',
                    shortcut: 'N',
                    onSelect: () => focusArea(stepArea(area, areaCount, 1)),
                  },
                onShots && {
                  type: 'checkbox',
                  label: 'Outline changed areas',
                  checked: outlines,
                  onCheckedChange: (on) => changeView({ outlines: on }),
                  closeOnClick: true,
                },
                onShots && {
                  type: 'checkbox',
                  label: 'Checkerboard',
                  checked: checkerboard,
                  onCheckedChange: setCheckerboard,
                  closeOnClick: true,
                },
                onShots &&
                  ignore && {
                    type: 'checkbox',
                    label: 'Draw ignore regions',
                    checked: ignoring,
                    onCheckedChange: (on) => {
                      ignore.onMode(on ? 'ignore' : 'comments')
                      if (on && !phone) setDrawer('details')
                    },
                    closeOnClick: true,
                  },
                ignoring &&
                  canPlace && {
                    label: 'Place an ignore region',
                    onSelect: () => place('ignore'),
                  },
                separator,
                { label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => setHelpOpen(true) },
                { label: 'Close build', shortcut: 'Esc', onSelect: close },
              ])}
            />
          </span>
        }
        actions={
          <span className={styles.meta}>
            {queue ? (
              <span className={styles.queue} role="group" aria-label="Your review queue">
                <span>
                  {queue.position === undefined
                    ? `${queue.total} left`
                    : `${queue.position} of ${queue.total}`}
                </span>
                <Hint text="Previous build" keys="⇧K">
                  <IconButton
                    label="Previous build in the queue"
                    disabled={!queue.previous}
                    onClick={() => queue.previous && queue.open(queue.previous)}
                  >
                    <ChevronLeftIcon />
                  </IconButton>
                </Hint>
                <Hint text="Next build" keys="⇧J">
                  <IconButton
                    label="Next build in the queue"
                    disabled={!queue.next}
                    onClick={() => queue.next && queue.open(queue.next)}
                  >
                    <ChevronRightIcon />
                  </IconButton>
                </Hint>
              </span>
            ) : null}
            <span className={styles.facts}>
              {phone ? null : replaced}
              <ReviewTarget target={data.reviewTarget} />
              {build.prNumber ? (
                <span>PR #{build.prNumber}</span>
              ) : build.branch ? (
                <code title={build.branch}>{build.branch}</code>
              ) : null}
              {build.author && author ? (
                <span className={styles.author}>
                  <span aria-hidden="true">
                    <Avatar type="user" id={build.author.login} name="" image={null} size={20} />
                  </span>
                  {author}
                </span>
              ) : null}
              <RelativeTime iso={build.createdAt} />
            </span>
          </span>
        }
      />
      <PaneTabs>
        <SegmentedLinks
          label="Build"
          items={[
            {
              key: 'shots',
              label: <Counted text="Screenshots" count={progress.total} />,
              current: onShots,
              ...tabLink(undefined),
            },
            {
              key: 'activity',
              label: 'Activity',
              current: tab === 'activity',
              ...tabLink('activity'),
            },
            {
              key: 'comments',
              label: <Counted text="Comments" count={count} />,
              current: tab === 'comments',
              ...tabLink('comments'),
            },
          ]}
        />
        <span className={styles.grow} />
        <RequestReviewPicker
          open={requesting}
          onOpenChange={setRequesting}
          trigger={
            <Button variant="ghost" className={styles.request} aria-label="Request review">
              <UserPlusIcon size={16} />
              <span>Request review</span>
            </Button>
          }
          workspace={project.workspaceSlug}
          project={project.slug}
          projectName={project.name}
          number={build.number}
        />
        {unchanged.possible ? (
          <Button variant="primary" onClick={() => unchanged.ask()}>
            Approve build <Kbd>⇧A</Kbd>
          </Button>
        ) : null}
        {undecided > 1 ? (
          <Button className={styles.approveAll} onClick={() => approveAll()}>
            Approve all {undecided} <Kbd>⇧A</Kbd>
          </Button>
        ) : null}
        {onShots && selected ? (
          <span className={styles.toggles}>
            <Hint text="Details" keys="I">
              <IconButton
                label="Details"
                aria-pressed={drawer === 'details'}
                onClick={() => toggleDrawer('details')}
              >
                <DetailsIcon />
              </IconButton>
            </Hint>
            <Hint text="Comments" keys="C">
              <IconButton
                label="Comments"
                aria-pressed={drawer === 'comments'}
                onClick={() => toggleDrawer('comments')}
              >
                <MessageSquareIcon />
              </IconButton>
            </Hint>
          </span>
        ) : null}
      </PaneTabs>
      {phone ? replaced : null}

      <SaveBar
        review={review}
        onOpen={(name) => {
          review.dismissFailed([name])
          show(data.diffs.find((d) => d.name === name))
          focusStage()
        }}
      />
      <BuildNotices
        data={failedBuild ? { ...data, build: { ...build, errorMessage: null } } : data}
        className={styles.notices}
      />

      {tab === 'activity' ? (
        <div className={styles.column}>
          <h2>Activity</h2>
          <ActivityTab {...params} number={build.number} onOpenComment={showThread} />
        </div>
      ) : tab === 'comments' ? (
        <div className={styles.column}>
          <h2>Comments</h2>
          <CommentForm
            data={data}
            target={undefined}
            text={buildText}
            onText={changeBuildText}
            fieldRef={field}
            onUnpin={() => {}}
            onLeave={() => field.current?.blur()}
          />
          <CommentThreads
            {...params}
            number={build.number}
            named
            focusedId={hot}
            empty="Write the first one above."
            onShowSnapshot={(name, id) => {
              setHot(id)
              setDrawer('comments')
              void navigate({
                search: ({ tab: _was, ...prev }) => ({ ...prev, shot: name }),
                replace: true,
                resetScroll: false,
              })
            }}
          />
        </div>
      ) : build.status === 'expired' ? (
        <EmptyState icon={<HourglassIcon />} title="This build has expired">
          Its screenshots were deleted under the project's retention policy.
        </EmptyState>
      ) : failedBuild ? (
        <div className={styles.stage}>
          <div className={styles.failed}>
            <StatusIcon status="failed" size={24} decorative />
            <h2>This build failed</h2>
            <p>{build.errorMessage ?? 'The server gave no reason.'}</p>
            {baseline ? <p>The baseline stays at build {baselineFrom}.</p> : null}
            <Button
              {...clientLink({
                to: '/workspaces/$workspace/triage',
                params: { workspace: project.workspaceSlug },
              })}
            >
              Open in Triage
            </Button>
          </div>
        </div>
      ) : !selected || !kind ? (
        isActive(build.status) ? null : (
          <EmptyState icon={<ImagesIcon />} title="No screenshots in this build">
            The upload contained no PNG files.
          </EmptyState>
        )
      ) : (
        <div className={styles.body}>
          <Strip
            groups={groups}
            selected={selected}
            names={stripNames}
            onNames={(on) => changeView({ names: on })}
            phone={phone}
            unchangedOpen={unchangedOpen}
            onUnchangedOpen={(open) => {
              setUnchangedChoice(open)
              // The one on screen goes back into the fold: the first to look at takes its place.
              if (!open && kind === 'unchanged') choose(undefined)
            }}
            review={buildReview}
            progress={reviewable ? progress : { reviewed: 0, total: 0 }}
            decisions={decisions}
            threads={threads}
            links={links}
            onOpen={openShot}
            onStep={step}
            menu={shotMenu}
          />
          <div className={styles.work}>
            <Stage
              stageRef={stageRef}
              shot={shown ?? selected}
              comparable={comparable}
              mode={imageMode}
              panes={panes}
              pane={pane}
              canvas={canvas}
              scale={scale}
              zoomed={scrolls}
              area={area}
              onArea={(index, pointer) => {
                focusArea(index)
                afterPointer(pointer)
              }}
              outlines={outlines}
              checkerboard={checkerboard}
              flip={flip}
              mix={mix}
              onMix={setMix}
              split={split}
              onSplit={setSplit}
              peeking={peeking}
              baselineFrom={baselineFrom}
              commit={build.commitSha.slice(0, 7)}
              soloNote={
                lost ??
                (selected.status === 'added'
                  ? 'New. There is no baseline yet.'
                  : selected.status === 'removed'
                    ? "This build didn't upload it."
                    : selected.status === 'unchanged'
                      ? 'Same as the baseline'
                      : '')
              }
              annotations={annotations}
              placing={placing}
              files={sight.files}
              stageKey={sight.stageKey}
              retry={sight.retry}
              onFile={sight.onFile}
              onReload={sight.reload}
              steady={looked.steady}
              onStep={step}
            />
            {review.rejecting ? (
              <RejectForm
                key={review.rejectName}
                review={review}
                reason={reasons[review.rejectName ?? ''] ?? ''}
                onReason={(name, reason) => setReasons((was) => ({ ...was, [name]: reason }))}
                hint={
                  author
                    ? `${author} gets the reason${build.prNumber ? `, and so does PR #${build.prNumber}` : ''}`
                    : 'What needs to change?'
                }
                onCancel={cancelReject}
              />
            ) : null}
            {decided && reviewable && progress.total > 0 && progress.reviewed === progress.total ? (
              <DoneBar
                build={build}
                total={progress.total}
                rejected={decisions.filter((d) => d === 'rejected').length}
                next={queue?.next}
                onNext={(request) => queue?.open(request)}
              />
            ) : null}
            {placing ? (
              <PlacerBar placing={placing} />
            ) : (
              <Dock
                shot={selected}
                kind={kind}
                decision={decision}
                undo={undo}
                review={gated}
                waiting={sight.sight === 'loading' || sight.sight === 'baseline-loading'}
                comparable={comparable}
                mode={imageMode}
                onMode={setMode}
                flip={flip}
                onFlip={changeFlip}
                areas={areaCount}
                area={area}
                onNextArea={(event) => {
                  focusArea(stepArea(area, areaCount, 1))
                  afterPointer(event.detail > 0)
                }}
                zoom={zoom}
                onZoom={(by, event) => {
                  changeZoom(by)
                  afterPointer(event.detail > 0)
                }}
                onPrevious={
                  previous === selected
                    ? undefined
                    : (event: MouseEvent) => {
                        step(-1)
                        afterPointer(event.detail > 0)
                      }
                }
                onNext={
                  next === selected
                    ? undefined
                    : (event: MouseEvent) => {
                        step(1)
                        afterPointer(event.detail > 0)
                      }
                }
              />
            )}
          </div>
        </div>
      )}

      {drawer && onShots ? (
        <ReviewDrawer
          data={data}
          shot={selected}
          tab={drawer}
          onTab={setDrawer}
          onClose={closeDrawer}
          comments={count}
          focusedId={hot}
          onOpenComment={showThread}
          onShowSnapshot={(name, id) => {
            setHot(id)
            choose(name)
          }}
          ignorePanel={ignoring ? ignore.panel : null}
          ignored={ignore?.regions.length ?? 0}
          composer={
            <CommentForm
              data={data}
              target={target}
              text={text}
              onText={changeText}
              fieldRef={field}
              onPin={canPlace ? () => place('comment') : undefined}
              onUnpin={() =>
                setHeld(text.trim() === '' || !held ? undefined : { ...held, draft: null })
              }
              onLeave={focusStage}
            />
          }
        />
      ) : null}
      {issue.dialog}
      {questions}
      {unchanged.question}
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} imageDrag />
    </div>
  )
}

export namespace NextBuildReview {
  export interface Props {
    data: Build.Detail
  }
}
