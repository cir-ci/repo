import {
  ActivityIcon,
  Avatar,
  BellIcon,
  BlocksIcon,
  BuildingIcon,
  DatabaseIcon,
  KeyboardIcon,
  LayersIcon,
  OverviewIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SunIcon,
  UserIcon,
  UsersIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useState } from 'react'

import { NavLink } from '#app/NavLink.tsx'
import { DrawerSection } from '#app/next/DrawerParts.tsx'
import { workspacesQuery } from '#features/instance/api/admin.ts'
import { PROJECT_PAGE_ICONS } from '#features/project-settings/page-icons.tsx'
import { capabilitiesQuery } from '#features/projects/api/index.ts'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { HttpError } from '#lib/http.ts'
import { useSettingsReturnStore } from '#lib/stores/settings-return-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { usePhone } from '#lib/use-phone.ts'

import { PROJECT_PAGE_PATHS, projectPages } from './project-pages.ts'
import { menuSelection, projectInAddress } from './settings-menu-model.ts'
import { useWorkspaces } from './use-workspaces.ts'

const WORKSPACE_PAGES = [
  { key: 'general', label: 'General', icon: <SlidersIcon />, manage: true },
  { key: 'members', label: 'Members', icon: <UsersIcon />, manage: false },
  { key: 'sign-in', label: 'Sign-in and domains', icon: <ShieldCheckIcon />, manage: true },
  { key: 'integrations', label: 'Integrations', icon: <BlocksIcon />, manage: true },
  { key: 'storage', label: 'Storage and retention', icon: <DatabaseIcon />, manage: true },
] as const

/**
 * The next design's settings menu, the whole of the settings drawer: every page by name, in an
 * order that never changes (your account, the workspace, the project being set up, the other
 * projects, the instance). Who sees which page is today's rule (`SettingsNav`): pages only owners
 * and admins can change are left out for everyone else, and the instance is for its admins. The
 * hubs are the Overview rows.
 */
export function SettingsMenu() {
  const phone = usePhone()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const selection = menuSelection(pathname)
  const { data: caps } = useQuery(capabilitiesQuery())
  const admin = caps?.instanceAdmin === true
  const { workspace: opened } = useWorkspaces(useChosenWorkspace())
  const { data: model, error } = useSidebarModel(opened?.slug)
  // An instance admin can look at a workspace they aren't in: only the instance's list knows its name.
  const { data: all } = useQuery({ ...workspacesQuery(), enabled: admin })
  const listed = all?.workspaces.find((w) => w.slug === opened?.slug)
  // An address can name a workspace that doesn't exist: nobody lists it, and it gets no section.
  const unknown = admin
    ? all !== undefined && !listed
    : error instanceof HttpError && error.status === 404
  const workspace = unknown ? undefined : opened
  const outside = admin && listed !== undefined && (!listed.youAreMember || listed.deletedAt)
  const canManage = model?.canManage === true

  // The project in the address; on other pages the last one seen here, else the one they came from.
  const cameFrom = useSettingsReturnStore((s) => s.app)
  const inAddress = workspace ? projectInAddress(pathname, workspace.slug) : undefined
  const [seen, setSeen] = useState(inAddress)
  if (inAddress && inAddress !== seen) setSeen(inAddress)
  const wanted =
    inAddress ?? seen ?? (workspace ? projectInAddress(cameFrom, workspace.slug) : undefined)
  const projects = model?.projects ?? []
  const project = projects.find((p) => p.slug === wanted)

  return (
    <>
      <DrawerSection id="settings-account" label="Your account">
        <NavLink to="/account/profile" icon={<UserIcon />}>
          Profile
        </NavLink>
        <NavLink to="/account/notifications" icon={<BellIcon />}>
          Notifications
        </NavLink>
        <NavLink to="/account/appearance" icon={<SunIcon />}>
          Appearance
        </NavLink>
        {phone ? null : (
          <NavLink to="/account/shortcuts" icon={<KeyboardIcon />}>
            Keyboard shortcuts
          </NavLink>
        )}
      </DrawerSection>
      {workspace ? (
        <DrawerSection id="settings-workspace" label={listed?.name ?? workspace.name}>
          {admin ? (
            <NavLink
              to="/workspaces/$workspace/settings"
              params={{ workspace: workspace.slug }}
              icon={<OverviewIcon />}
              selected={selection === 'workspace/overview'}
            >
              Overview
            </NavLink>
          ) : null}
          {outside
            ? null
            : WORKSPACE_PAGES.filter((page) => canManage || !page.manage).map((page) => (
                <NavLink
                  key={page.key}
                  to={`/workspaces/$workspace/settings/${page.key}`}
                  params={{ workspace: workspace.slug }}
                  icon={page.icon}
                  selected={selection === `workspace/${page.key}`}
                >
                  {page.label}
                </NavLink>
              ))}
        </DrawerSection>
      ) : null}
      {workspace && project ? (
        <DrawerSection id="settings-project" label={project.name}>
          <NavLink
            to="/$workspace/$project/settings"
            params={{ workspace: workspace.slug, project: project.slug }}
            icon={<OverviewIcon />}
            selected={selection === 'project/overview'}
          >
            Overview
          </NavLink>
          {projectPages(canManage).map((page) => (
            <NavLink
              key={page.key}
              to={PROJECT_PAGE_PATHS[page.key]}
              params={{ workspace: workspace.slug, project: project.slug }}
              icon={PROJECT_PAGE_ICONS[page.key]}
              selected={selection === `project/${page.key}`}
            >
              {page.label}
            </NavLink>
          ))}
        </DrawerSection>
      ) : null}
      {workspace && !outside ? (
        <DrawerSection id="settings-projects" label={project ? 'Other projects' : 'Projects'}>
          {projects
            .filter((p) => p !== project)
            .map((p) => (
              <NavLink
                key={p.slug}
                to="/$workspace/$project/settings"
                params={{ workspace: workspace.slug, project: p.slug }}
                icon={
                  <Avatar
                    type="project"
                    aria-hidden
                    slug={p.slug}
                    name={p.name}
                    color={p.color}
                    icon={p.icon}
                    size={18}
                  />
                }
                selected={false}
              >
                {p.name}
              </NavLink>
            ))}
          <NavLink
            to="/workspaces/$workspace/settings/projects"
            params={{ workspace: workspace.slug }}
            icon={<LayersIcon />}
            selected={selection === 'workspace/projects'}
          >
            All projects
          </NavLink>
        </DrawerSection>
      ) : null}
      {admin ? (
        <DrawerSection id="settings-instance" label="Instance">
          <NavLink
            to="/instance/overview"
            icon={<OverviewIcon />}
            selected={selection === 'instance/overview'}
          >
            Overview
          </NavLink>
          <NavLink
            to="/instance/accounts"
            icon={<UsersIcon />}
            selected={selection === 'instance/accounts'}
          >
            Accounts
          </NavLink>
          <NavLink
            to="/instance/workspaces"
            icon={<BuildingIcon />}
            selected={selection === 'instance/workspaces'}
          >
            All workspaces
          </NavLink>
          <NavLink
            to="/instance/settings"
            icon={<SlidersIcon />}
            selected={selection === 'instance/settings'}
          >
            Instance settings
          </NavLink>
          <NavLink
            to="/instance/health"
            icon={<ActivityIcon />}
            selected={selection === 'instance/health'}
          >
            Health
          </NavLink>
        </DrawerSection>
      ) : null}
    </>
  )
}
