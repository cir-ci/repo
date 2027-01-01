import { Button, EmptyState, NavItem, SearchIcon, TextField } from '@circi/ui'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import {
  DrawerBar,
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerSection,
} from '#app/next/DrawerParts.tsx'
import { useDrawer } from '#app/next/use-drawer.ts'
import { useLoadingAnnouncement } from '#features/builds/list/loading.ts'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { QuerySkeleton } from '#lib/QueryBoundary.tsx'
import { useRecentSearchesStore } from '#lib/stores/recent-searches-store.ts'
import { useRecentStore } from '#lib/stores/recent-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { isPlainClick } from '#lib/use-client-link.ts'

import { useSearchResults } from './api.ts'
import { CommandIcon } from './CommandIcon.tsx'
import type { Entry } from './entry.ts'
import { recentEntries } from './model.ts'
import { resultEntries } from './results.ts'

import findStyles from '#lib/FindField.module.css'

/** How many recent visits the empty search lists. */
const RECENT_SHOWN = 8

/**
 * Search in the drawer's place: builds, screenshots, branches, people and more of the workspace,
 * as the command menu finds them; before anything is typed, the latest searches and visits.
 */
export function SearchDrawer() {
  const drawer = useDrawer()
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const slug = workspace?.slug
  const [text, setText] = useState('')
  const q = text.trim()
  const { results, pending, failed, retry } = useSearchResults(slug, q)
  const projects = useSidebarModel(slug).data?.projects
  const searches = useRecentSearchesStore((s) => (slug ? s.byWorkspace[slug] : undefined)) ?? []
  const visits = useRecentStore((s) => (slug ? s.byWorkspace[slug] : undefined)) ?? []
  const [now] = useState(() => Date.now())
  const found = slug ? resultEntries({ workspace: slug, projects, allProjects: true }, results) : []
  const groups = [...new Set(found.map((e) => e.group))].map((group) => ({
    group,
    entries: found.filter((e) => e.group === group),
  }))
  const remember = () => {
    if (slug && q) useRecentSearchesStore.getState().record(slug, q)
  }

  return (
    <>
      <DrawerHead title="Search" />
      <DrawerBar>
        <span className={findStyles.root}>
          <SearchIcon size={14} className={findStyles.icon} aria-hidden="true" />
          <TextField
            label="Search"
            hideLabel
            type="search"
            placeholder="Builds, screenshots, people"
            value={text}
            onValueChange={setText}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              // First the words, then the search itself.
              event.preventDefault()
              if (text) setText('')
              else drawer.search(false)
            }}
          />
        </span>
      </DrawerBar>
      <DrawerBody>
        {q === '' ? (
          <>
            {searches.length > 0 ? (
              <DrawerSection id="search-recent" label="Recent searches">
                {searches.slice(0, 5).map((s) => (
                  <NavItem key={s} icon={<SearchIcon />} onClick={() => setText(s)}>
                    {s}
                  </NavItem>
                ))}
              </DrawerSection>
            ) : null}
            {visits.length > 0 ? (
              <DrawerSection id="search-visited" label="Recently opened">
                {recentEntries(visits, projects, now, location.pathname, RECENT_SHOWN).map((e) => (
                  <Result key={e.id} entry={e} />
                ))}
              </DrawerSection>
            ) : null}
          </>
        ) : failed ? (
          <EmptyState
            tone="failed"
            title="Couldn't search"
            action={
              <Button variant="secondary" onClick={retry}>
                Try again
              </Button>
            }
          />
        ) : found.length > 0 ? (
          groups.map(({ group, entries }) => (
            <DrawerSection key={group} id={`search-${group}`} label={group} count={entries.length}>
              {entries.map((e) => (
                <Result key={e.id} entry={e} onOpen={remember} />
              ))}
            </DrawerSection>
          ))
        ) : pending ? (
          <Searching />
        ) : (
          <DrawerEmpty title="Nothing matches">
            Try a build number, a branch or part of a screenshot's name.
          </DrawerEmpty>
        )}
      </DrawerBody>
    </>
  )
}

function Searching() {
  useLoadingAnnouncement(true, 'Searching')
  return <QuerySkeleton rows={6} />
}

function Result({ entry, onOpen }: Result.Props) {
  const navigate = useNavigate()
  const { path } = entry
  if (path === undefined) return null
  return (
    <NavItem
      href={path}
      icon={<CommandIcon entry={entry} />}
      onClick={(event) => {
        onOpen?.()
        if (!isPlainClick(event)) return
        event.preventDefault()
        void navigate({ href: path })
      }}
    >
      {entry.detail ? `${entry.label} · ${entry.detail}` : entry.label}
    </NavItem>
  )
}

namespace Result {
  export interface Props {
    entry: Entry
    onOpen?: () => void
  }
}
