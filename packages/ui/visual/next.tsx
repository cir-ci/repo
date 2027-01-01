// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/anybody/standard.css'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/libre-franklin'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { cdp, page, userEvent } from 'vitest/browser'

import { CheckIcon, RowMenuIcon } from '#src/icons.ts'
import {
  Badge,
  Button,
  CirciTheme,
  ConfirmDialog,
  createToastManager,
  Dialog,
  IconButton,
  Kbd,
  Menu,
  Pane,
  Select,
  StatusChip,
  Surface,
  TabList,
  TextField,
  ToastProvider,
  ToastViewport,
  tokens,
  Tooltip,
} from '#src/index.ts'

/**
 * The next design (src/next-design.ts): its primitives with the switch on, in both schemes, and
 * once in forced colors. Part of `ui.visual.test.tsx`, which imports it: one test file, one build.
 */

const Row = (props: { children: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
    {props.children}
  </div>
)

const ROLES = [
  { value: 'owner', label: 'Owner' },
  { value: 'member', label: 'Member' },
]
const TABS = [
  { value: 'details', label: 'Details' },
  { value: 'activity', label: 'Activity' },
  { value: 'comments', label: <>Comments 3</> },
]
const more = (
  <IconButton label="More">
    <RowMenuIcon />
  </IconButton>
)

/** Everything that is drawn without opening anything. */
const Sheet = () => (
  <div
    style={{
      display: 'grid',
      gap: 12,
      width: 720,
      padding: 24,
      boxSizing: 'border-box',
      background: tokens.surface.panel,
      color: tokens.text.primary,
    }}
  >
    <p
      style={{
        margin: 0,
        fontFamily: 'var(--circi-font-display)',
        fontSize: 'var(--circi-text-title)',
        fontStretch: 'var(--circi-display-stretch)',
        fontWeight: 'var(--circi-display-weight)',
      }}
    >
      Export to CSV
    </p>
    <Row>
      <Button variant="primary">
        Approve<Kbd>A</Kbd>
      </Button>
      <Button>
        Reject<Kbd>R</Kbd>
      </Button>
      <Button variant="ghost">Request review</Button>
      <Button variant="danger">Delete project</Button>
      <Button variant="link">Show all</Button>
      <Button variant="select-trigger">main</Button>
    </Row>
    <Row>
      <Button variant="primary" disabled>
        Save changes
      </Button>
      <Button disabled>Discard</Button>
      <Button variant="primary" leading={<CheckIcon />}>
        Invite
      </Button>
      <Button size="sm">Small</Button>
      <Button variant="filter">Branch</Button>
      <Button variant="filter" active>
        Status: Failed
      </Button>
      {more}
      <IconButton label="Off" disabled>
        <RowMenuIcon />
      </IconButton>
    </Row>
    <Row>
      <Button size="lg" variant="primary">
        Approve<Kbd>A</Kbd>
      </Button>
      <Button size="lg">Read the docs</Button>
    </Row>
    <Row>
      <Kbd>G</Kbd>
      <Kbd>⌘K</Kbd>
      <Kbd>Esc</Kbd>
      <Badge>12</Badge>
      <Badge tone="accent">3</Badge>
      <Badge shape="tag">1 ignored region</Badge>
      {(['approved', 'review', 'processing', 'failed', 'rejected'] as const).map((state) => (
        <Badge key={state} shape="tag" tone="state" state={state}>
          {state}
        </Badge>
      ))}
    </Row>
    <Row>
      {(
        [
          'approved',
          'needs-review',
          'processing',
          'failed',
          'rejected',
          'added',
          'removed',
          'flaky',
          'neutral',
          'no-baseline',
          'auto-approved',
          'expired',
          'uploading',
        ] as const
      ).map((status) => (
        <StatusChip key={status} status={status} />
      ))}
    </Row>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
      <TextField label="Slug" defaultValue="web-app" description="Used in addresses." />
      <TextField label="Name" placeholder="Web App" error="Enter a name" />
      <TextField label="Email" size="lg" disabled />
      <Select label="Role" items={ROLES} defaultValue="member" description="What they may do." />
      <Select label="Role" items={ROLES} placeholder="Pick a role" error="Pick a role" />
      <Select label="Role" items={ROLES} defaultValue="owner" disabled />
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
      <Pane
        label="Details"
        context="Build #98"
        actions={
          <>
            <Button>Reject</Button>
            <Button variant="primary">Approve</Button>
          </>
        }
      >
        The screenshot differs from its baseline by 0.4%.
      </Pane>
      <Surface variant="chrome">
        <TabList label="Sides" tabs={TABS} value="details" onChange={() => {}}>
          <div style={{ padding: 16 }}>Panel on the chrome</div>
        </TabList>
      </Surface>
    </div>
  </div>
)

/** A pane narrower than its tabs. */
const Narrow = () => (
  <div style={{ width: 240, background: tokens.surface.panel, color: tokens.text.primary }}>
    <TabList
      label="Sides"
      tabs={[...TABS, { value: 'baselines', label: 'Baselines' }]}
      value="details"
      onChange={() => {}}
    >
      <div style={{ padding: 16 }}>Panel</div>
    </TabList>
  </div>
)

const toasts = createToastManager()

/** What opens over the page: each is a case of its own, with how to open it. */
const OVERLAYS: Record<string, { ui: ReactNode; open?: () => Promise<void> }> = {
  'narrow-tabs': { ui: <Narrow /> },
  menu: {
    ui: (
      <Menu
        trigger={<Button>Actions</Button>}
        items={[
          { label: 'Open', shortcut: '↵' },
          { label: 'Copy link' },
          { type: 'separator' },
          { label: 'Delete', tone: 'danger' },
        ]}
      />
    ),
    open: async () => {
      page.getByRole('button', { name: 'Actions' }).element().focus()
      await userEvent.keyboard('{Enter}')
      await expect.element(page.getByRole('menu')).toBeVisible()
    },
  },
  select: {
    ui: (
      <div style={{ width: 240 }}>
        <Select label="Role" items={ROLES} defaultValue="member" />
      </div>
    ),
    open: async () => {
      page.getByRole('combobox', { name: 'Role' }).element().focus()
      await userEvent.keyboard('{Enter}')
      await expect.element(page.getByRole('listbox')).toBeVisible()
    },
  },
  tooltip: {
    ui: (
      <Tooltip content="More actions" side="bottom" defaultOpen>
        {more}
      </Tooltip>
    ),
    open: () => expect.element(page.getByRole('tooltip')).toBeVisible(),
  },
  dialog: {
    ui: (
      <Dialog
        open
        title="Invite someone"
        description="They get an email with a link."
        actions={
          <>
            <Button>Cancel</Button>
            <Button variant="primary">Invite</Button>
          </>
        }
      >
        <TextField label="Email" defaultValue="grace@example.test" />
      </Dialog>
    ),
  },
  confirm: {
    ui: (
      <ConfirmDialog
        open
        title="Delete web-app?"
        description="Its builds and screenshots are gone for good."
        onConfirm={() => {}}
      />
    ),
  },
  toast: {
    ui: (
      <ToastProvider manager={toasts}>
        <ToastViewport />
      </ToastProvider>
    ),
    open: async () => {
      const actionProps = { children: 'Undo' }
      toasts.add({ title: 'Approved home', data: { tone: 'success' }, timeout: 0, actionProps })
      toasts.add({ title: "Couldn't save: name is taken", data: { tone: 'error' }, timeout: 0 })
      await expect.element(page.getByText("Couldn't save: name is taken")).toBeVisible()
    },
  },
}

async function shoot(name: string, mode: 'light' | 'dark') {
  const overlay = OVERLAYS[name]
  const view = await render(
    <CirciTheme mode={mode} design="next">
      {overlay ? <div style={{ padding: 24 }}>{overlay.ui}</div> : <Sheet />}
    </CirciTheme>,
  )
  await overlay?.open?.()
  await document.fonts.ready
  return overlay ? page : page.elementLocator(view.container)
}

const forcedColors = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value }] })

describe('the next design', () => {
  for (const name of ['primitives', ...Object.keys(OVERLAYS)]) {
    for (const mode of ['light', 'dark'] as const) {
      // oxlint-disable-next-line vitest/valid-title -- generated: one test per case and scheme
      it(`${name}, ${mode}`, async () => {
        await expect(await shoot(name, mode)).toMatchScreenshot(`next/${name}/${mode}`)
      })
    }
  }

  it.each(['primitives', 'menu', 'toast'])('%s in forced colors', async (name) => {
    await forcedColors('active')
    const mode = window.matchMedia('(forced-colors: active)')
    const changes: boolean[] = []
    const note = () => changes.push(mode.matches)
    mode.addEventListener('change', note)
    try {
      const shown = await shoot(name, 'light')
      expect(mode.matches).toBe(true)
      // Taller than the viewport, the picture is taken after a resize that drops the emulation.
      expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(window.innerHeight)
      await expect(shown).toMatchScreenshot(`next/${name}/forced-colors`)
      expect(changes).toEqual([])
    } finally {
      mode.removeEventListener('change', note)
      await forcedColors('none')
    }
  })
})
