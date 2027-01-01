import { expect, it } from 'vitest'
import { page } from 'vitest/browser'

import { useSaveView } from '#features/views/api.ts'
import { keys } from '#lib/query-keys.ts'
import { renderPage } from '#test/support/render.tsx'

function Save() {
  const save = useSaveView('acme')
  return (
    <button type="button" onClick={() => save.mutate({ name: 'Mine', filters: {} })}>
      Save
    </button>
  )
}

it("a saved view makes the views' counts be asked for again", async () => {
  const { queryClient } = await renderPage(<Save />, {
    api: { 'POST /api/workspaces/acme/views': { body: { id: 'v9', name: 'Mine' } } },
  })
  queryClient.setQueryData(keys.viewCounts('acme'), { counts: [] })
  await page.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => queryClient.getQueryState(keys.viewCounts('acme'))?.isInvalidated)
    .toBe(true)
})
