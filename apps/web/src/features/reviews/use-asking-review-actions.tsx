import type { Review } from '@circi/api'

import { askingMenu, useApproveAll } from './use-approve-all.tsx'
import { useReviewActions } from './use-review-actions.ts'

/** The reviews' actions as the next design has them: approving a build asks first. Render `question` once. */
export function useAskingReviewActions(
  options: useReviewActions.Options,
): useReviewActions.Result & { question: useApproveAll.Result['question'] } {
  const actions = useReviewActions({ ...options, onlyWaiting: true })
  const { ask, question } = useApproveAll()
  const approve = (r: Review.Request) =>
    ask({
      id: r.id,
      workspace: r.workspace.slug,
      project: r.project.slug,
      number: r.build.number,
      title: r.build.title ?? null,
      requestId: r.id,
      leave: () => options.leave(r),
    })
  return {
    ...actions,
    approve,
    menu: (r, tab) => askingMenu(actions.menu(r, tab), () => approve(r)),
    question,
  }
}
