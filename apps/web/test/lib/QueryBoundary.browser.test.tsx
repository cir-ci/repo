import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

import { HttpError } from '#lib/http.ts'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { renderPage } from '#test/support/render.tsx'
import { settled } from '#test/support/settled.ts'

const idle = () => undefined

describe('QueryBoundary', () => {
  it('renders the data once it is there', async () => {
    await renderPage(
      <QueryBoundary query={{ data: ['a', 'b'], error: null, refetch: idle }}>
        {(rows) => <p>{rows.length} rows</p>}
      </QueryBoundary>,
    )
    await expect.element(page.getByText('2 rows')).toBeVisible()
  })

  it('shows the skeleton, not the children, while there is no data', async () => {
    const children = vi.fn<(data: string) => string>(() => 'loaded')
    await renderPage(
      <QueryBoundary query={{ data: undefined, error: null, refetch: idle }}>
        {children}
      </QueryBoundary>,
    )
    await settled()
    expect(children).not.toHaveBeenCalled()
    expect(page.getByText('loaded').elements()).toHaveLength(0)
  })

  it('shows the error with a retry that refetches when there is no data', async () => {
    const refetch = vi.fn<() => unknown>()
    await renderPage(
      <QueryBoundary query={{ data: undefined, error: new Error('boom'), refetch }}>
        {() => null}
      </QueryBoundary>,
    )
    await expect.element(page.getByText('boom')).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the data when a refresh fails, says so, and offers to try again', async () => {
    const refetch = vi.fn<() => unknown>()
    await renderPage(
      <QueryBoundary query={{ data: 'earlier', error: new Error('boom'), refetch }}>
        {(data) => <p>{data}</p>}
      </QueryBoundary>,
    )
    await expect.element(page.getByText('earlier')).toBeVisible()
    await expect.element(page.getByText("Couldn't refresh. This may be out of date.")).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => refetch).toHaveBeenCalledTimes(1)
  })

  it('drops the data when the server says the person may not see it any more', async () => {
    await renderPage(
      <QueryBoundary
        query={{ data: 'earlier', error: new HttpError(403, 'Not allowed'), refetch: idle }}
      >
        {(data) => <p>{data}</p>}
      </QueryBoundary>,
    )
    await expect.element(page.getByText('Not allowed')).toBeVisible()
    expect(page.getByText('earlier').elements()).toHaveLength(0)
  })

  it('says "not found" in the page\'s words for a 404', async () => {
    await renderPage(
      <QueryBoundary
        query={{ data: undefined, error: new HttpError(404, 'nope'), refetch: idle }}
        notFound="This project doesn't exist"
      >
        {() => null}
      </QueryBoundary>,
    )
    await expect.element(page.getByText("This project doesn't exist")).toBeVisible()
  })

  it('shows the forbidden state instead of the error when the check accepts it', async () => {
    await renderPage(
      <QueryBoundary
        query={{ data: undefined, error: new HttpError(403, 'no'), refetch: idle }}
        forbidden={<p>Admins only</p>}
        isForbidden={(error) => error instanceof HttpError && error.status === 403}
      >
        {() => null}
      </QueryBoundary>,
    )
    await expect.element(page.getByText('Admins only')).toBeVisible()
    expect(page.getByRole('button', { name: 'Try again' }).elements()).toHaveLength(0)
  })
})
