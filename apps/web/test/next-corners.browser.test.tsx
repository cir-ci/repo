import { afterEach, describe, expect, it } from 'vitest'

import baseline from '#features/baselines/BaselinePage.module.css'
import baselines from '#features/baselines/BaselinesPage.module.css'
import discussion from '#features/builds/Discussion.module.css'
import command from '#features/command/CommandMenu.module.css'
import project from '#features/projects/ProjectPage.module.css'
import projects from '#features/projects/ProjectsPage.module.css'

/** Boxes that the approved design draws square and the current one round. */
const BOXES = {
  'the projects on Home': projects['list'],
  'the way to Triage above the builds': project['openTriage'],
  'the baselines of a project': baselines['list'],
  'the history of a baseline': baseline['history'],
  'the project in search': command['chip'],
  'a thread of comments': discussion['thread'],
}
const corner = (className: string | undefined) => {
  if (!className) throw new Error('no such class')
  const box = document.body.appendChild(document.createElement('div'))
  box.className = className
  const { borderTopLeftRadius } = getComputedStyle(box)
  box.remove()
  return borderTopLeftRadius
}

describe('the corners of boxes', () => {
  afterEach(() => {
    delete document.documentElement.dataset['circiDesign']
  })

  it.each(Object.entries(BOXES))('%s: square in the new design only', (_, className) => {
    expect(corner(className)).not.toBe('0px')
    document.documentElement.dataset['circiDesign'] = 'next'
    expect(corner(className)).toBe('0px')
  })
})
