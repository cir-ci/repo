import type { Inbox } from '@circi/api'

import { askingMenu, useApproveAll } from '#features/reviews/use-approve-all.tsx'

import { useInboxActions } from './use-inbox-actions.ts'

/** The Inbox's actions as the next design has them: approving a build asks first. Render `question` once. */
export function useAskingInboxActions(options: useInboxActions.Options): useInboxActions.Result & {
  question: useApproveAll.Result['question']
} {
  const actions = useInboxActions(options)
  const { ask, question } = useApproveAll()
  const approve = (item: Inbox.Item) => {
    const { workspace, project, build } = item
    if (!workspace || !project || !build) return
    ask({
      id: item.id,
      workspace: workspace.slug,
      project: project.slug,
      number: build.number,
      title: build.title ?? null,
      leave: () => options.leave(item),
    })
  }
  return {
    ...actions,
    approve,
    menu: (item) => askingMenu(actions.menu(item), () => approve(item)),
    question,
  }
}
