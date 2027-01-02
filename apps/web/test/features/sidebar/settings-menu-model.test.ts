import { describe, expect, it } from 'vitest'

import { menuSelection, projectInAddress } from '#features/sidebar/settings-menu-model.ts'

describe('the project an address is in', () => {
  it.each([
    ['/acme/web', 'web'],
    ['/acme/web/settings/general', 'web'],
    ['/acme/web/builds/12?tab=all#top', 'web'],
    ['/acme/a%20b', 'a b'],
    ['/acme/%E0%A4%A', '%E0%A4%A'],
    ['/other/web/settings', undefined],
    ['/workspaces/acme/settings', undefined],
    ['/account/profile', undefined],
    ['/acme', undefined],
    [undefined, undefined],
  ])('%s: %s', (address, project) => {
    expect(projectInAddress(address, 'acme')).toBe(project)
  })
})

describe('the entry of a page', () => {
  it.each([
    ['/account/profile', 'account/profile'],
    ['/workspaces/acme/settings', 'workspace/overview'],
    ['/workspaces/acme/settings/integrations/gitlab', 'workspace/integrations'],
    ['/workspaces/acme/settings/projects', 'workspace/projects'],
    ['/acme/web/settings', 'project/overview'],
    ['/acme/web/settings/token', 'project/token'],
    ['/instance/overview', 'instance/overview'],
    ['/integrations/github/setup', 'instance/settings'],
  ])('%s is %s', (address, entry) => {
    expect(menuSelection(address)).toBe(entry)
  })
})
