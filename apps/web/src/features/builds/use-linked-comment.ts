import type { Build, Comment } from '@circi/api'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { ROUTE } from './search.ts'

/**
 * A link to a comment (the inbox's "mentioned you"): once the comments are in, `onThread` shows the
 * thread and its screenshot is selected. Done once per link.
 */
export function useLinkedComment({
  linked,
  comments,
  ordered,
  onThread,
}: useLinkedComment.Options) {
  const navigate = useNavigate({ from: ROUTE })
  const [linkedDone, setLinkedDone] = useState<string | undefined>(undefined)
  const linkedComment = linked ? comments?.find((c) => c.id === linked) : undefined
  const linkedRoot = linkedComment
    ? (comments?.find((c) => c.id === linkedComment.parentId) ?? linkedComment)
    : undefined
  if (linked && linkedRoot && linkedDone !== linked) {
    setLinkedDone(linked)
    onThread(linkedRoot.id)
  }
  const linkedShot = linkedRoot?.snapshotName
  const shotShown = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!linked || !linkedShot || shotShown.current === linked) return
    if (!ordered.some((d) => d.name === linkedShot)) return
    shotShown.current = linked
    void navigate({ search: (prev) => ({ ...prev, shot: linkedShot }), replace: true })
  }, [linked, linkedShot, ordered, navigate])
}

export namespace useLinkedComment {
  export interface Options {
    /** The comment the address names. */
    linked: string | undefined
    /** The build's comments; undefined until they are loaded. */
    comments: readonly Comment.Item[] | undefined
    ordered: readonly Build.DiffItem[]
    /** Called while rendering, so it may only set state. */
    onThread: (rootId: string) => void
  }
}
