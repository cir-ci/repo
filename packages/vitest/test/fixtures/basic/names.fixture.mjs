import { beforeEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'

beforeEach(() => {
  document.body.innerHTML = '<div data-testid="box" style="width:40px;height:20px"></div>'
})

it.each(['דף הבית', 'עמוד הגדרות', 'price: 5', 'price: $5'])('%s', async () => {
  await expect(page.getByTestId('box')).toMatchScreenshot()
})
