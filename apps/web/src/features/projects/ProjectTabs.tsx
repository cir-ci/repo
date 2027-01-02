import { PaneTabs, SegmentedLinks, useDesign } from '@circi/ui'

import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { useClientLink } from '#lib/use-client-link.ts'

import styles from './ProjectTabs.module.css'

/** A project's pages side by side, at the start of the next design's row under the header. */
export function ProjectTabs({ workspace, project, current, builds }: ProjectTabs.Props) {
  const clientLink = useClientLink()
  const names = useCrumbNames(workspace, project)
  const params = { workspace, project }
  return (
    <SegmentedLinks
      label={`${names.project?.name ?? project} pages`}
      items={[
        {
          key: 'builds',
          label: (
            <>
              Builds
              {builds === undefined ? null : <span className={styles.count}>{builds}</span>}
            </>
          ),
          current: current === 'builds',
          ...clientLink({ to: '/$workspace/$project', params }),
        },
        {
          key: 'baselines',
          label: 'Baselines',
          current: current === 'baselines',
          ...clientLink({ to: '/$workspace/$project/baselines', params }),
        },
        {
          key: 'sites',
          label: 'Sites',
          current: current === 'sites',
          ...clientLink({ to: '/$workspace/$project/sites', params }),
        },
      ]}
    />
  )
}

/** The same on a page that has nothing else in that row; today's design has no such row. */
export function ProjectTabsRow(props: ProjectTabs.Props) {
  if (useDesign() !== 'next') return null
  return (
    <PaneTabs>
      <ProjectTabs {...props} />
    </PaneTabs>
  )
}

export namespace ProjectTabs {
  export interface Props {
    workspace: string
    project: string
    current: 'builds' | 'baselines' | 'sites'
    /** How many builds the list has, once known. */
    builds?: number | undefined
  }
}
