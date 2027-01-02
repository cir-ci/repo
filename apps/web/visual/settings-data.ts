import { sidebarModel, sidebarProject } from '#test/support/fixtures.ts'

import { ada, ago, alan, grace, HOUR } from './data.ts'

/** What the settings pages' pictures have on top of `next-data.ts`. No token, secret or password is ever in here. */

const WEB = '/api/projects/acme/web'
const DAY = 24 * HOUR
export const LONG =
  'Marketing website and customer onboarding, including every localized landing page'

const workspaces = [{ slug: 'acme', name: 'Acme', picture: null, role: 'owner' as const }]
export const capabilities = (over: object = {}) => ({
  canCreateWorkspace: true,
  instanceAdmin: true,
  setupPending: false,
  lastWorkspace: 'acme',
  belongsToWorkspace: true,
  manageableWorkspaces: workspaces,
  refusingWorkspaces: [],
  mailConfigured: true,
  ...over,
})

export const projectSettings = (over: object = {}) => ({
  canManage: true,
  settings: {
    name: 'Web App',
    slug: 'web',
    defaultBranch: 'main',
    diffThreshold: 0.005,
    autoApproveDefaultBranch: false,
    blockMergeOnChanges: true,
    flakyBlocksMerge: null,
    assignTriageToOnCall: null,
    retentionDays: 365,
    reviewTargetHours: 24,
    reviewOverdueNotifyUserId: null,
    closeReviewsOnNewerBuild: true,
    reRequestOnNewerBuild: true,
    autoApproveNoChanges: true,
    requireRejectReason: false,
    flakyAfterChanges: 3,
    snoozeDefaultDays: 7,
    staticHostingEnabled: true,
    sitesFromActions: false,
    sitesArtifactName: 'circi-site',
    sitesArtifactSiteName: null,
  },
  appearance: { color: 'slate', icon: null },
  workspace: { flakyBlocksMerge: true },
  webhooks: [],
  webhookEvents: ['build.completed', 'build.reviewed'],
  github: { configured: false, webhookUrl: 'https://circi.test/webhooks/github', link: null },
  sitesConfigured: true,
  sitesFromActionsResult: null,
  ...over,
})

const delivery = (id: string, statusCode: number) => ({
  deliveryId: id,
  event: 'build.completed',
  test: false,
  attempt: 1,
  statusCode,
  error: null,
  createdAt: ago(2 * HOUR),
})
export const webhooks = () => [
  {
    id: 'h1',
    url: 'https://hooks.example.test/circi',
    events: ['build.completed', 'build.reviewed'],
    enabled: true,
    createdAt: ago(20 * DAY),
    deliveries: [delivery('d1', 204), delivery('d2', 204)],
  },
  {
    id: 'h2',
    url: 'https://hooks.example.test/always/fails',
    events: ['build.completed'],
    enabled: true,
    createdAt: ago(20 * DAY),
    deliveries: [delivery('d3', 500)],
  },
]

const person = (id: string, userId: string, name: string, role: string) => ({
  id,
  userId,
  role,
  user: { name, email: `${userId}@example.test`, image: null },
})
export const organization = (more: ReturnType<typeof person>[] = []) => ({
  id: 'workspace1',
  name: 'Acme',
  slug: 'acme',
  members: [
    person('m1', ada.id, ada.name, 'owner'),
    person('m2', grace.id, grace.name, 'admin'),
    person('m3', alan.id, alan.name, 'member'),
    ...more,
  ],
  invitations: [
    {
      id: 'i1',
      email: 'katherine@example.test',
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.parse(ago(0)) + 3 * DAY),
    },
  ],
})
export const manyPeople = () =>
  Array.from({ length: 60 }, (_, i) =>
    person(`x${i}`, `x${i}`, i === 0 ? LONG : `Person ${i + 1}`, 'member'),
  )

const usage = (slug: string, name: string, bytes: number, retentionDays: number) => ({
  slug,
  name,
  color: 'slate',
  icon: null,
  retentionDays,
  files: 1200,
  bytes,
})
export const storage = (over: object = {}) => ({
  canManage: true,
  totalBytes: 4_200_000_000,
  totalFiles: 18_230,
  kinds: [
    { kind: 'screenshot', files: 12_000, bytes: 3_000_000_000 },
    { kind: 'diff', files: 2200, bytes: 700_000_000 },
    { kind: 'thumbnail', files: 4000, bytes: 100_000_000 },
    { kind: 'site', files: 30, bytes: 400_000_000, versions: 5 },
  ],
  projects: [usage('web', 'Web App', 3_200_000_000, 365), usage('docs', 'Docs', 1_000_000_000, 90)],
  defaultRetentionDays: 90,
  ...over,
})
export const manyProjects = () =>
  Array.from({ length: 80 }, (_, i) =>
    usage(`p${i}`, i === 0 ? LONG : `Project ${i + 1}`, 1e9 - i * 1e7, 90),
  )

const catalog = (kind: string, name: string, group: string, description: string) => ({
  kind,
  name,
  group,
  description,
  status: 'available',
  built: true,
  connectable: true,
  logo: kind,
  credentials: [
    {
      name: 'token',
      label: 'Access token',
      secret: true,
      optional: false,
      description: 'With permission to write statuses and comments.',
    },
  ],
  oauth: false,
  mapping: { label: 'Repository', placeholder: 'acme/web', fields: [] },
  links: null,
})
const CATALOG = [
  catalog('github', 'GitHub', 'git', 'A check and one summary comment on the pull request.'),
  catalog('gitlab', 'GitLab', 'git', 'A commit status and one note on the merge request.'),
  catalog('slack', 'Slack', 'chat', 'Review notices in one channel per project.'),
  catalog('linear', 'Linear', 'issues', 'A Create issue button on the build.'),
  catalog('figma', 'Figma', 'design', 'A frame beside the screenshot it is linked to.'),
]
const connected = (kind: string, group: string, kindName: string, name: string, over = {}) => ({
  id: `id-${kind}`,
  kind,
  group,
  kindName,
  name,
  needsAttention: false,
  attentionReason: null,
  projectCount: 2,
  createdAt: ago(40 * DAY),
  ...over,
})
export const integrations = (over: object = {}) => ({
  canManage: true,
  integrations: [
    connected('gitlab', 'git', 'GitLab', 'acme-group'),
    connected('slack', 'chat', 'Slack', 'Acme HQ', {
      needsAttention: true,
      attentionReason: 'Slack no longer accepts the access token.',
    }),
  ],
  catalog: CATALOG,
  ...over,
})

const account = (id: string, name: string, over: object = {}) => ({
  id,
  email: `${id}@example.test`,
  name,
  image: null,
  instanceAdmin: false,
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: ago(90 * DAY),
  lastSignInAt: ago(3 * HOUR),
  workspaceCount: 1,
  ...over,
})
export const accounts = (more = 0) => {
  const list = [
    account(ada.id, ada.name, { instanceAdmin: true, workspaceCount: 2 }),
    account(grace.id, grace.name),
    account('left', 'Former Colleague', { banned: true, banReason: 'Left the company' }),
    ...Array.from({ length: more }, (_, i) => account(`x${i}`, i === 0 ? LONG : `Person ${i + 1}`)),
  ]
  return { accounts: list.slice(0, 25), total: list.length, page: 1, pageSize: 25 }
}
const instanceWorkspace = (slug: string, name: string, over: object = {}) => ({
  id: slug,
  name,
  slug,
  picture: null,
  memberCount: 6,
  projectCount: 3,
  storageBytes: 1_500_000_000,
  createdAt: ago(90 * DAY),
  deletedAt: null,
  daysLeft: null,
  ownerName: ada.name,
  youAreMember: true,
  ...over,
})
const field = <T>(value: T, over: object = {}) => ({
  value,
  source: 'default',
  env: null,
  ...over,
})
const instanceSettings = () => ({
  publicUrl: 'https://circi.example.test',
  previousPublicHosts: [],
  config: {
    workspaceCreation: field('admin'),
    signIn: {
      password: field(true),
      email: field(true),
      sso: field(true, { source: 'env', env: 'AUTH_SSO' }),
    },
    limits: {
      defaultProjectRetentionDays: field(90, { source: 'stored' }),
      gcGraceHours: field(24),
      uploadTimeoutMinutes: field(60),
      jobRetentionDays: field(14),
      staticSitesMaxMb: field(200),
      webhookTimeoutSeconds: field(10),
    },
    smtp: {
      source: 'stored',
      env: null,
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      user: 'mailer',
      from: 'CirCI <circi@example.test>',
      passwordSaved: true,
    },
    slack: { source: 'none', env: null, clientId: '', secretSaved: false },
    sso: [
      {
        id: 'github',
        name: 'GitHub',
        clientId: 'example-client',
        issuer: null,
        trustedForEmail: true,
        secretSaved: true,
        source: 'env',
        env: 'AUTH_GITHUB_*',
      },
    ],
  },
  githubApp: { source: 'none', appId: null },
  staticSites: { host: 'sites.example.test' },
  storage: { driver: 'fs', bucket: null },
  webhooksAllowPrivateAddresses: false,
})
const finding = (id: string, level: string, label: string, detail: string, over: object = {}) => ({
  id,
  level,
  label,
  detail,
  value: null,
  message: detail,
  fix: null,
  ...over,
})

/** The drawer's projects, for someone who manages the workspace or doesn't. */
export const sidebar = (canManage: boolean) =>
  sidebarModel({
    canManage,
    projects: [
      sidebarProject({ slug: 'web', name: 'Web App' }),
      sidebarProject({ slug: 'docs', name: 'Docs' }),
    ],
  })

/** What the pages are told about a member who manages nothing. */
export const memberRoutes = () => ({
  'GET /api/capabilities': capabilities({ instanceAdmin: false, manageableWorkspaces: [] }),
  'GET /api/projects/acme/web/settings': projectSettings({ canManage: false }),
  'GET /api/workspaces/acme/sidebar': sidebar(false),
})

/** The answers of every settings page, by "METHOD /path". */
export const settingsRoutes = (): Record<string, unknown> => ({
  'GET /api/capabilities': capabilities(),
  'GET /api/workspaces/acme/sidebar': sidebar(true),
  'GET /api/workspaces/acme': {
    canManage: true,
    isOwner: true,
    name: 'Acme',
    slug: 'acme',
    picture: null,
  },
  'GET /api/workspaces/acme/settings': {
    canManage: true,
    settings: { flakyBlocksMerge: true, assignTriageToOnCall: true, retentionDays: 90 },
    projects: [
      {
        slug: 'docs',
        name: 'Docs',
        color: 'moss',
        icon: null,
        flakyBlocksMerge: false,
        assignTriageToOnCall: null,
      },
    ],
  },
  'GET /api/workspaces/acme/auth': {
    canManage: true,
    settings: {
      emailLoginEnabled: true,
      passwordLoginEnabled: true,
      signinGithub: false,
      signinGoogle: false,
    },
    instance: { password: true, email: true, github: true, google: false },
  },
  'GET /api/workspaces/acme/members/sign-in': {
    members: [
      { userId: ada.id, methods: ['password', 'sso'] },
      { userId: grace.id, methods: ['github'] },
    ],
  },
  'GET /api/workspaces/acme/member-projects': {
    projects: {
      [ada.id]: [
        { slug: 'web', name: 'Web App', color: 'slate', icon: null },
        { slug: 'docs', name: 'Docs', color: 'moss', icon: null },
        ...['api', 'ads', 'shop', 'blog', 'help', 'jobs'].map((slug) => ({
          slug,
          name: slug,
          color: 'slate',
          icon: null,
        })),
      ],
    },
  },
  'GET /api/workspaces/acme/domains': {
    domains: [
      { id: 'd1', domain: 'example.test', verified: true },
      {
        id: 'd2',
        domain: 'mail.example.test',
        verified: false,
        dnsName: '_circi.mail.example.test',
        dnsValue: 'circi-verify=example',
      },
    ],
  },
  'GET /api/workspaces/acme/sso': { providers: [] },
  'GET /api/workspaces/acme/storage': storage(),
  'GET /api/workspaces/acme/integrations': integrations(),
  'GET /api/workspaces/acme/integrations/id-gitlab/targets': {
    targets: [{ id: 'r1', name: 'acme/web' }],
  },
  'GET /api/inbox/preferences': {
    emailReviewRequested: true,
    emailReviewOverdue: true,
    pushReviewRequested: true,
    pushMentioned: true,
    pushReviewOutcome: false,
  },
  'GET /api/account/email-change': { pendingEmail: null },
  [`GET ${WEB}/settings`]: projectSettings(),
  [`GET ${WEB}/rules`]: {
    canManage: true,
    rules: [],
    rotation: { startsOn: null, members: [] },
  },
  [`GET ${WEB}/sites`]: {
    configured: true,
    dnsTarget: 'sites.example.test',
    canManage: true,
    sites: [
      {
        slug: 'storybook',
        customDomain: null,
        name: 'Storybook',
        kindLabel: 'Storybook',
        branches: [],
        versions: [
          {
            commitSha: 'abcdef1234567',
            address: null,
            branch: 'main',
            totalBytes: 10_240_000,
            createdAt: ago(5 * HOUR),
          },
        ],
      },
    ],
  },
  [`GET ${WEB}/ignore-regions`]: {
    regions: [],
    snapshots: [
      {
        name: 'checkout / payment',
        regions: 2,
        latest: { buildNumber: 7, sha256: 'after', width: 1280, height: 800 },
      },
    ],
  },
  'GET /api/instance/accounts': accounts(),
  'GET /api/instance/workspaces': {
    workspaces: [
      instanceWorkspace('acme', 'Acme'),
      instanceWorkspace('labs', 'Labs', { youAreMember: false }),
      instanceWorkspace('old', 'Old experiments', { deletedAt: ago(3 * DAY), daysLeft: 27 }),
    ],
  },
  'GET /api/instance/settings': instanceSettings(),
  'GET /api/instance/github-app': {
    source: 'none',
    canManage: true,
    appId: null,
    slug: null,
    htmlUrl: null,
    warning: null,
    blocked: null,
    defaultName: 'CirCI (circi.example.test)',
  },
  [`GET ${WEB}/token`]: {
    canManage: true,
    hint: 'circi_…',
    createdAt: ago(90 * DAY),
    createdBy: { id: ada.id, name: ada.name },
    lastUsedAt: ago(HOUR),
  },
  'GET /api/instance/health/checks': {
    warned: true,
    findings: [
      finding('storage', 'ok', 'Storage', 'Local disk, writable.', { value: '/var/lib/circi' }),
      finding('host:www', 'warn', 'Cookies on www', 'Sets a cookie for the whole domain.', {
        value: 'www.example.test sets _ga with Domain=example.test',
        fix: 'Make the cookie host-only.',
      }),
    ],
  },
  'GET /api/instance/health/queues': {
    queues: [
      {
        queue: 'diff',
        pending: 14,
        running: 3,
        failed: 1,
        oldestPendingAt: ago(HOUR / 60),
        retrying: 0,
        mostRetried: null,
      },
    ],
  },
  'GET /api/instance/health/address-checklist': {
    publicUrl: 'https://circi.example.test',
    steps: [],
    dismissed: true,
    previousHosts: [],
  },
})

export const signedOut = (over: object = {}) => ({
  'GET /api/auth-methods': {
    password: true,
    email: true,
    workspaceSso: true,
    sso: [
      { id: 'github', name: 'GitHub' },
      { id: 'google', name: 'Google' },
    ],
    ...over,
  },
})

const session = (id: string, userAgent: string, hours: number) => ({
  id,
  token: id,
  userAgent,
  ipAddress: '192.0.2.10',
  createdAt: ago(hours * HOUR),
  updatedAt: ago(hours * HOUR),
  expiresAt: ago(-7 * DAY),
})
export const sessions = () => ({
  data: [
    session('s1', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14) Gecko/20100101 Firefox/130.0', 1),
    session('s2', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', 30),
  ],
  error: null,
})

/** One integration's page: which channel each project posts to. */
export const integrationRoutes = () => ({
  'GET /api/workspaces/acme/integrations/id-slack/projects': {
    canManage: true,
    configured: true,
    integration: connected('slack', 'chat', 'Slack', 'Acme HQ', {
      needsAttention: true,
      attentionReason: 'Slack no longer accepts the access token.',
    }),
    definition: {
      ...CATALOG.find((entry) => entry.kind === 'slack'),
      mapping: {
        description: 'Choose a channel for each project.',
        targetLabel: 'Channel',
        targetKind: 'select',
        fields: [
          {
            kind: 'events',
            key: 'events',
            label: 'Events',
            options: [
              { event: 'review.requested', label: 'Review requested' },
              { event: 'build.rejected', label: 'Build rejected' },
            ],
            defaults: ['review.requested'],
          },
        ],
      },
    },
    projects: [
      {
        slug: 'web',
        name: 'Web App',
        mapping: {
          ref: 'C01WEB',
          name: 'web-reviews',
          extra: { name: 'web-reviews', events: ['review.requested'] },
        },
      },
      { slug: 'docs', name: 'Docs', mapping: null },
    ],
  },
  'GET /api/workspaces/acme/integrations/id-slack/targets': {
    targets: [{ id: 'C01WEB', name: 'web-reviews', label: '#web-reviews' }],
  },
})

/** One screenshot's page in Ignore regions: its baseline, the regions and its history. */
export const baselineRoutes = () => {
  const name = 'checkout / payment'
  const approver = { id: ada.id, name: ada.name }
  return {
    [`GET ${WEB}/baselines`]: {
      project: { slug: 'web', name: 'Web App', defaultBranch: 'main' },
      baselines: [
        {
          name,
          buildName: 'default',
          width: 400,
          height: 300,
          sizeBytes: 2048,
          fileSha256: 'head-payment',
          thumbnailSha256: null,
          buildNumber: 7,
          commitSha: 'abcdef1',
          approvedAt: ago(DAY),
          approvedBy: approver,
        },
      ],
    },
    [`GET ${WEB}/flaky`]: { builds: 10, flaky: [] },
    [`GET ${WEB}/ignore-regions`]: {
      regions: [
        {
          id: 'region-1',
          name,
          x: 24,
          y: 200,
          width: 160,
          height: 44,
          createdAt: ago(DAY),
          createdBy: approver,
        },
      ],
      snapshots: [
        {
          name,
          regions: 1,
          latest: { buildNumber: 7, sha256: 'head-payment', width: 400, height: 300 },
        },
      ],
    },
    [`GET ${WEB}/snapshots/${encodeURIComponent(name)}/history`]: {
      defaultBranch: 'main',
      default: [
        {
          build: {
            number: 7,
            branch: 'main',
            status: 'complete',
            reviewStatus: 'approved',
            createdAt: ago(DAY),
          },
          status: 'changed',
          approvedBy: approver,
          image: { sha256: 'head-payment', thumbnail: null, width: 400, height: 300 },
        },
      ],
      branch: null,
    },
  }
}
