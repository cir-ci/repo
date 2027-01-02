import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { create } from 'zustand'

import { useReviewQueue, useReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { usePaneFocus } from '#lib/use-pane-focus.ts'
import { useSlashKey } from '#lib/use-slash-key.ts'
import { useStays } from '#lib/use-stays.ts'
import { useUnlistedLink } from '#lib/use-unlisted-link.ts'
import { renderPage } from '#test/support/render.tsx'

const build = (number: number) => ({ workspace: 'acme', project: 'web', number })

function Place({ number }: { number: number }) {
  const place = useReviewQueue(build(number))
  return (
    <p data-testid="place">
      {place
        ? `${place.at} of ${place.of} ${place.previous?.number} ${place.next?.number}`
        : 'none'}
    </p>
  )
}

function Link({ chosen, ids }: { chosen: string | undefined; ids: string[] }) {
  return <p data-testid="link">{String(useUnlistedLink(chosen, ids))}</p>
}

function Stays() {
  return <p data-testid="stays">{String(useStays(60))}</p>
}

function Slash({ go }: { go: () => boolean }) {
  useSlashKey(go)
  return <input aria-label="field" />
}

const useShown = create(() => ({ id: 'a' }))
function Pane() {
  const id = useShown((s) => s.id)
  usePaneFocus(id)
  return (
    <>
      <button type="button">outside</button>
      <div id="content" style={{ height: 50, overflow: 'auto' }}>
        <div key={id}>
          <h2 data-row-id={id} tabIndex={-1}>
            {id}
          </h2>
          <button type="button">act</button>
          <div style={{ height: 500 }} />
        </div>
      </div>
    </>
  )
}

const linkSays = () => document.querySelector('[data-testid="link"]')?.textContent

describe('useReviewQueue', () => {
  beforeEach(() =>
    useReviewQueueStore.getState().setQueue({ builds: [5, 7, 3].map(build), from: '/reviews' }),
  )
  afterEach(() => useReviewQueueStore.getState().reset())

  it.each([
    [5, '1 of 3 undefined 7'],
    [7, '2 of 3 5 3'],
    [3, '3 of 3 7 undefined'],
    [9, 'none'],
  ])('places build #%i', async (number, text) => {
    await renderPage(<Place number={number} />)
    await expect.element(page.getByTestId('place')).toHaveTextContent(text)
  })
})

describe('useUnlistedLink', () => {
  it('is a link until the item was in the list, then never again', async () => {
    const { screen } = await renderPage(<Link chosen="b" ids={['a']} />)
    await expect.poll(linkSays).toBe('true')
    await screen.rerender(<Link chosen="b" ids={['a', 'b']} />)
    await expect.poll(linkSays).toBe('false')
    await screen.rerender(<Link chosen="b" ids={['a']} />)
    await expect.poll(linkSays).toBe('false')
    await screen.rerender(<Link chosen="c" ids={['a']} />)
    await expect.poll(linkSays).toBe('true')
    await screen.rerender(<Link chosen={undefined} ids={['a']} />)
    await expect.poll(linkSays).toBe('false')
  })
})

describe('useStays', () => {
  it('is true only after the component stayed', async () => {
    await renderPage(<Stays />)
    expect(page.getByTestId('stays').element().textContent).toBe('false')
    await expect.element(page.getByTestId('stays')).toHaveTextContent('true')
  })
})

describe('useSlashKey', () => {
  it('runs from the page, and leaves the key to a field', async () => {
    const go = vi.fn<() => boolean>(() => true)
    await renderPage(<Slash go={go} />)
    await userEvent.keyboard('/')
    expect(go).toHaveBeenCalledTimes(1)
    await page.getByRole('textbox', { name: 'field' }).click()
    await userEvent.keyboard('/')
    expect(go).toHaveBeenCalledTimes(1)
    await expect.element(page.getByRole('textbox', { name: 'field' })).toHaveValue('/')
  })
})

describe('usePaneFocus', () => {
  it('a focus that went with the item goes to the next one, which starts at its top', async () => {
    useShown.setState({ id: 'a' })
    await renderPage(<Pane />)
    page.getByRole('button', { name: 'act' }).element().focus()
    document.querySelector('#content')!.scrollTop = 100
    useShown.setState({ id: 'b' })
    await expect.element(page.getByRole('heading', { name: 'b' })).toHaveFocus()
    expect(document.querySelector('#content')!.scrollTop).toBe(0)
  })
  it('a focus elsewhere stays', async () => {
    useShown.setState({ id: 'a' })
    await renderPage(<Pane />)
    page.getByRole('button', { name: 'outside' }).element().focus()
    useShown.setState({ id: 'b' })
    await new Promise((done) => setTimeout(done, 50))
    await expect.element(page.getByRole('button', { name: 'outside' })).toHaveFocus()
  })
})
