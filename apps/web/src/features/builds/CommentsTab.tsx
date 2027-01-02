import type { Comment } from '@circi/api'
import {
  Avatar,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  MessageSquareIcon,
  regionColor,
  Text,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { Fragment, type Ref, useEffect, useRef, useState } from 'react'

import {
  commentsQuery,
  useAddComment,
  useDeleteComment,
  useEditComment,
  useMentionMembers,
} from '#features/builds/api/discussion.ts'
import { regionHueStyle, regionThreads } from '#features/regions/geometry.ts'
import { type Mention, splitMentions } from '#lib/mentions.ts'
import { RelativeTime } from '#lib/RelativeTime.tsx'
import { toast } from '#lib/toast.ts'

import { Composer } from './Composer.tsx'
import { groupThreads, type Thread } from './timeline.ts'

import styles from './Discussion.module.css'

/**
 * The build's discussion: threads with replies and a field for a new comment (the C key
 * focuses it). A comment on a region is written in the popover on the image, not here.
 */
export function CommentsTab(props: CommentsTab.Props) {
  const { workspace, project, number } = props
  const members = useMentionMembers(workspace, project)
  const add = useAddComment(workspace, project, number)
  return (
    <>
      <Composer
        members={members}
        label="Comment"
        submitLabel="Comment"
        inputRef={props.composerRef}
        pending={add.isPending}
        error={add.error?.message}
        onSubmit={(body, clear) =>
          add.mutate(
            { body },
            {
              onSuccess: () => {
                clear()
                toast('Comment added')
              },
            },
          )
        }
      />
      <CommentThreads
        {...props}
        empty="Press C to write one, or drag over a screenshot to comment on a region."
      />
    </>
  )
}

export namespace CommentsTab {
  export interface Props {
    workspace: string
    project: string
    number: number
    /** The thread to scroll to and focus (a marker or an activity line was chosen). */
    focusedId: string | null
    composerRef: Ref<HTMLTextAreaElement>
    /** A pinned comment's snapshot chip: show that snapshot and mark the thread. */
    onShowSnapshot: (snapshotName: string, commentId: string) => void
  }
}

/** The build's threads with their replies; the field for a new comment is the page's. */
export function CommentThreads({
  workspace,
  project,
  number,
  focusedId,
  onShowSnapshot,
  named = false,
  empty,
}: CommentThreads.Props) {
  const { data, error, isPending } = useQuery(commentsQuery(workspace, project, number))
  const members = useMentionMembers(workspace, project)
  const comments = data?.comments ?? []
  const threads = groupThreads(comments)
  // Pinned threads are numbered as their markers are on their snapshot, so a thread has the number
  // (and the hue) of its marker whichever snapshot is on screen.
  const numbering = new Map(
    [...new Set(comments.flatMap((c) => (c.snapshotName ? [c.snapshotName] : [])))].flatMap(
      (name) => regionThreads(comments, name).map((c, i) => [c.id, i + 1] as const),
    ),
  )

  return (
    <>
      {error ? <Banner tone="danger">{error.message}</Banner> : null}
      {isPending ? (
        <Text tone="secondary" role="status">
          Loading comments…
        </Text>
      ) : threads.length === 0 ? (
        <EmptyState icon={<MessageSquareIcon />} size="section" title="No comments yet">
          {empty}
        </EmptyState>
      ) : (
        <div className={styles.list} role="list" aria-label="Comments">
          {threads.map((t) => (
            <ThreadView
              key={t.root.id}
              thread={t}
              members={members}
              number={numbering.get(t.root.id)}
              focused={t.root.id === focusedId}
              workspace={workspace}
              project={project}
              build={number}
              named={named}
              onShow={onShowSnapshot}
            />
          ))}
        </div>
      )}
    </>
  )
}

export namespace CommentThreads {
  export interface Props extends Omit<CommentsTab.Props, 'composerRef'> {
    /** Names the screenshot of every thread about one, not only of those pinned to a region. */
    named?: boolean
    /** What to do when there are none. */
    empty: string
  }
}

function ThreadView({
  thread,
  members,
  number,
  focused,
  workspace,
  project,
  build,
  named,
  onShow,
}: ThreadView.Props) {
  const [replying, setReplying] = useState(false)
  const add = useAddComment(workspace, project, build)
  const { root, replies } = thread
  const card = useRef<HTMLDivElement>(null)
  // A marker or an activity line points here: scroll to the thread and move focus into it.
  useEffect(() => {
    if (!focused) return
    card.current?.focus()
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [focused])
  return (
    <div
      ref={card}
      role="listitem"
      className={styles.thread}
      data-thread-id={root.id}
      data-region={number ? '' : undefined}
      style={number ? regionHueStyle(regionColor(number)) : undefined}
      data-focused={focused ? '' : undefined}
      tabIndex={-1}
    >
      <CommentView
        comment={root}
        members={members}
        workspace={workspace}
        project={project}
        build={build}
      >
        {root.snapshotName && (named || root.region) ? (
          <button
            type="button"
            className={styles.pin}
            onClick={() => root.snapshotName && onShow(root.snapshotName, root.id)}
          >
            {number ? `${number} · ` : ''}
            {root.snapshotName}
          </button>
        ) : null}
      </CommentView>
      {replies.map((r) => (
        <div key={r.id} className={styles.reply}>
          <CommentView
            comment={r}
            members={members}
            workspace={workspace}
            project={project}
            build={build}
          />
        </div>
      ))}
      {replying ? (
        <div className={styles.reply}>
          <Composer
            members={members}
            label="Reply"
            autoFocus
            submitLabel="Reply"
            pending={add.isPending}
            error={add.error?.message}
            onCancel={() => setReplying(false)}
            onSubmit={(body) =>
              add.mutate(
                { body, parentId: root.id },
                {
                  onSuccess: () => {
                    setReplying(false)
                    toast('Reply added')
                  },
                },
              )
            }
          />
        </div>
      ) : (
        <div className={styles.reply}>
          <Button size="sm" variant="ghost" onClick={() => setReplying(true)}>
            Reply
          </Button>
        </div>
      )}
    </div>
  )
}

namespace ThreadView {
  export interface Props {
    thread: Thread
    members: readonly Mention.Member[]
    number: number | undefined
    focused: boolean
    workspace: string
    project: string
    build: number
    named: boolean
    onShow: (snapshotName: string, commentId: string) => void
  }
}

/** The one face every comment by someone who has left shares. */
const LEFT_MEMBER_ID = 'left-member'

function CommentView({ comment, members, workspace, project, build, children }: CommentView.Props) {
  const [editing, setEditing] = useState(false)
  const edit = useEditComment(workspace, project, build)
  const remove = useDeleteComment(workspace, project, build)
  const [deleting, setDeleting] = useState(false)
  // The live name while the account resolves (so renames show), else the name kept on the comment.
  const name = comment.author?.name ?? comment.authorName ?? 'Someone who has left'
  const deleted = comment.deletedAt !== null
  return (
    <div className={styles.comment}>
      {comment.author ? (
        <Avatar type="user" {...comment.author} />
      ) : (
        <Avatar type="user" id={LEFT_MEMBER_ID} name={name} image={null} />
      )}
      <div className={styles.eventBody}>
        <div className={styles.line}>
          <Text>
            <strong>{name}</strong>
          </Text>
          <Text variant="small" tone="tertiary">
            <RelativeTime iso={comment.createdAt} />
            {comment.editedAt ? ' (edited)' : ''}
          </Text>
          {children}
        </div>
        {deleted ? (
          <Text tone="tertiary">This comment was deleted.</Text>
        ) : editing ? (
          <Composer
            members={members}
            label="Edit comment"
            autoFocus
            initial={comment.body}
            submitLabel="Save"
            pending={edit.isPending}
            error={edit.error?.message}
            onCancel={() => setEditing(false)}
            onSubmit={(body) =>
              edit.mutate(
                { id: comment.id, body },
                {
                  onSuccess: () => {
                    setEditing(false)
                    toast('Comment saved')
                  },
                },
              )
            }
          />
        ) : (
          <p className={styles.commentBody}>
            <Text>
              {splitMentions(comment.body, members).map((piece) =>
                piece.member ? (
                  <span
                    key={piece.at}
                    className={styles.mention}
                    data-mention=""
                    title={piece.member.name}
                  >
                    @{piece.member.name}
                  </span>
                ) : (
                  <Fragment key={piece.at}>{piece.text}</Fragment>
                ),
              )}
            </Text>
          </p>
        )}
        {!deleted && !editing && (comment.mine || comment.canDelete) ? (
          <div className={styles.actions}>
            {comment.mine ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
            {comment.canDelete ? (
              <Button
                size="sm"
                variant="ghost"
                loading={remove.isPending}
                onClick={() => setDeleting(true)}
              >
                Delete
              </Button>
            ) : null}
          </div>
        ) : null}
        {remove.error ? (
          <Text variant="small" tone="failed" role="alert">
            {remove.error.message}
          </Text>
        ) : null}
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this comment?"
          description="It can't be restored."
          confirmLabel="Delete"
          loading={remove.isPending}
          onConfirm={() =>
            remove.mutate(comment.id, {
              onSuccess: () => toast('Comment deleted'),
              onSettled: () => setDeleting(false),
            })
          }
        />
      </div>
    </div>
  )
}

namespace CommentView {
  export interface Props {
    comment: Comment.Item
    members: readonly Mention.Member[]
    workspace: string
    project: string
    build: number
    children?: React.ReactNode
  }
}
