import { memo, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'

import { useStable } from '#lib/use-stable.ts'

it('keeps one function for a memoized child and runs the latest one', async () => {
  const drawn = vi.fn<() => void>()
  const got = vi.fn<(n: number) => void>()
  const Child = memo(function Child({ onPress }: { onPress: () => void }) {
    drawn()
    return <button onClick={onPress}>Press</button>
  })
  function Parent() {
    const [n, setN] = useState(0)
    const onPress = useStable(() => {
      got(n)
      setN(n + 1)
    })
    return <Child onPress={onPress} />
  }
  await render(<Parent />)
  const button = page.getByRole('button', { name: 'Press' })
  await button.click()
  await button.click()
  await button.click()
  expect(got.mock.calls).toEqual([[0], [1], [2]])
  expect(drawn).toHaveBeenCalledOnce()
})
