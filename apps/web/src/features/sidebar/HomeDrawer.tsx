import type { Sidebar } from '@circi/api'
import {
  Avatar,
  BlocksIcon,
  ExpandMoreIcon,
  ChevronRightIcon,
  GlobeIcon,
  HammerIcon,
  IconButton,
  LayersIcon,
  ListFilterIcon,
  NavItem,
  PlusIcon,
  RowMenuIcon,
  SlidersIcon,
  Tooltip,
  UsersIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useParams, useRouterState } from '@tanstack/react-router'
import { useId, useState } from 'react'

import { NavLink } from '#app/NavLink.tsx'
import {
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerQuery,
  DrawerSection,
} from '#app/next/DrawerParts.tsx'
import { countOrUndefined, currentSection, pinnedViews } from '#app/shell-model.ts'
import { capabilitiesQuery } from '#features/projects/api/index.ts'
import { ProjectContextMenu } from '#features/projects/ProjectContextMenu.tsx'
import { viewCountsQuery, viewCountText } from '#features/views/api.ts'
import { useDrawerPrefs, useDrawerStore } from '#lib/stores/drawer-store.ts'
import { useOverlayStore } from '#lib/stores/overlay-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'

import { useSidebarModel } from './api.ts'
import { useWorkspaces } from './use-workspaces.ts'

import styles from './Drawers.module.css'

/**
 * Home's drawer: the workspace's saved views (the pinned ones, with how many builds each lists),
 * the pinned projects, every project with its pages, and the workspace's own pages.
 */
export function HomeDrawer() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const query = useSidebarModel(workspace?.slug)
  const { data: caps } = useQuery(capabilitiesQuery())
  const setNewProjectOpen = useOverlayStore((s) => s.setNewProjectOpen)
  const canCreate = (caps?.manageableWorkspaces.length ?? 0) > 0
  return (
    <>
      <DrawerHead
        title="Home"
        actions={
          canCreate ? (
            <Tooltip content="New project" side="bottom">
              <IconButton label="New project" onClick={() => setNewProjectOpen(true)}>
                <PlusIcon strokeWidth={2} />
              </IconButton>
            </Tooltip>
          ) : null
        }
      />
      <DrawerBody current={pathname}>
        <nav aria-label="Home">
          <NavLink to="/" icon={<LayersIcon />}>
            All projects
          </NavLink>
          {workspace ? (
            <DrawerQuery query={query} announce="Loading projects">
              {(model) => <Sections workspace={workspace.slug} model={model} />}
            </DrawerQuery>
          ) : null}
        </nav>
      </DrawerBody>
    </>
  )
}

function Sections({ workspace, model }: { workspace: string; model: Sidebar.Model }) {
  const params = useParams({ strict: false })
  const pinned = model.projects.filter((p) => p.pinned)
  const all = model.projects.toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      {model.views.length > 0 ? (
        <Views workspace={workspace} model={model} current={params.view} />
      ) : null}
      {pinned.length > 0 ? (
        <DrawerSection id="favorites" label="Favorites">
          {pinned.map((project) => (
            <ProjectContextMenu key={project.slug} workspace={workspace} project={project.slug}>
              <NavLink
                to="/$workspace/$project"
                params={{ workspace, project: project.slug }}
                // The project's own row under Projects is the one that marks the page.
                selected={false}
                icon={<Mark project={project} />}
              >
                {project.name}
              </NavLink>
            </ProjectContextMenu>
          ))}
        </DrawerSection>
      ) : null}
      <DrawerSection id="projects" label="Projects">
        {all.length === 0 ? (
          <DrawerEmpty title="No projects yet">
            A project holds the builds of one app or component library.
          </DrawerEmpty>
        ) : (
          all.map((project) => (
            <ProjectRows
              key={project.slug}
              workspace={workspace}
              project={project}
              isCurrent={params.workspace === workspace && params.project === project.slug}
              canManage={model.canManage}
            />
          ))
        )}
      </DrawerSection>
      <DrawerSection id="workspace" label="Workspace">
        <NavLink
          to="/workspaces/$workspace/settings/members"
          params={{ workspace }}
          icon={<UsersIcon />}
        >
          Members
        </NavLink>
        {model.canManage ? (
          <NavLink
            to="/workspaces/$workspace/settings/integrations"
            params={{ workspace }}
            icon={<BlocksIcon />}
          >
            Integrations
          </NavLink>
        ) : null}
      </DrawerSection>
    </>
  )
}

function Views({ workspace, model, current }: Views.Props) {
  const [showAll, setShowAll] = useState(false)
  const { data: counts } = useQuery(viewCountsQuery(workspace))
  const pinned = pinnedViews(model.views)
  const rest = model.views.filter((v) => !v.pinned).toSorted((a, b) => a.position - b.position)
  // The open view is always listed, pinned or not.
  const shown = [...pinned, ...rest.filter((v) => showAll || v.id === current)]
  return (
    <DrawerSection id="views" label="Views">
      {shown.map((view) => {
        const count = viewCountText(counts, view.id)
        return (
          <NavLink
            key={view.id}
            to="/workspaces/$workspace/views/$view"
            params={{ workspace, view: view.id }}
            icon={<ListFilterIcon />}
            selected={current === view.id}
            {...(count === undefined
              ? {}
              : { count, countLabel: count === '1' ? 'build' : 'builds' })}
          >
            {view.name}
          </NavLink>
        )
      })}
      {rest.length > 0 ? (
        <NavItem more icon={<RowMenuIcon />} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Fewer views' : 'All views'}
        </NavItem>
      ) : null}
    </DrawerSection>
  )
}

namespace Views {
  export interface Props {
    workspace: string
    model: Sidebar.Model
    current: string | undefined
  }
}

/** A project and, unfolded, its pages. The open project starts unfolded. */
function ProjectRows({ workspace, project, isCurrent, canManage }: ProjectRows.Props) {
  const id = useId()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const section = isCurrent ? currentSection(pathname) : undefined
  const key = `${workspace}/${project.slug}`
  const open = useDrawerPrefs().projects[key] ?? isCurrent
  const setProject = useDrawerStore((s) => s.setProject)
  const params = { workspace, project: project.slug }
  const waiting = countOrUndefined(project.needsReview)
  const counted =
    waiting === undefined
      ? {}
      : { count: waiting, countLabel: waiting === 1 ? 'needs review' : 'need review' }
  return (
    <>
      <div className={styles.project}>
        <ProjectContextMenu workspace={workspace} project={project.slug}>
          <NavLink
            to="/$workspace/$project"
            params={params}
            icon={<Mark project={project} />}
            selected={isCurrent && !open}
            {...(open ? {} : counted)}
          >
            {project.name}
          </NavLink>
        </ProjectContextMenu>
        <button
          type="button"
          className={styles.expand}
          aria-expanded={open}
          aria-controls={id}
          aria-label={`${project.name} pages`}
          onClick={() => setProject(key, !open)}
        >
          {open ? <ExpandMoreIcon size={12} /> : <ChevronRightIcon size={12} />}
        </button>
      </div>
      <div id={id} className={styles.pages} hidden={!open}>
        {open ? (
          <>
            <NavLink
              to="/$workspace/$project"
              params={params}
              icon={<HammerIcon />}
              selected={section === 'builds'}
              {...counted}
            >
              Builds
            </NavLink>
            <NavLink
              to="/$workspace/$project/baselines"
              params={params}
              icon={<LayersIcon />}
              selected={section === 'baselines'}
            >
              Baselines
            </NavLink>
            {project.siteCount > 0 ? (
              <NavLink
                to="/$workspace/$project/sites"
                params={params}
                icon={<GlobeIcon />}
                selected={section === 'sites'}
              >
                Sites
              </NavLink>
            ) : null}
            {canManage ? (
              <NavLink
                to="/$workspace/$project/settings"
                params={params}
                icon={<SlidersIcon />}
                selected={false}
              >
                Settings
              </NavLink>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  )
}

namespace ProjectRows {
  export interface Props {
    workspace: string
    project: Sidebar.Project
    isCurrent: boolean
    canManage: boolean
  }
}

const Mark = ({ project }: { project: Sidebar.Project }) => (
  <Avatar
    type="project"
    aria-hidden
    slug={project.slug}
    name={project.name}
    color={project.color}
    icon={project.icon}
    size={16}
  />
)
