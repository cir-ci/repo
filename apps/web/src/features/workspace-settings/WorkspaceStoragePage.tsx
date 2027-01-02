import {
  Banner,
  Button,
  EmptyState,
  HardDriveIcon,
  NumberField,
  SettingsRow,
  SettingsSection,
  Avatar,
  Text,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import { useSaveWorkspaceSettings } from '#features/members/api.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { numberOf, textOf } from '#lib/number-field.ts'
import { toast } from '#lib/toast.ts'
import { useDraft } from '#lib/use-draft.ts'
import { useFocusAfterSave } from '#lib/use-focus-after-save.ts'

import {
  dayCount,
  fileCount,
  formatBytes,
  kindRows,
  storageQuery,
  projectRows,
  workspaceGeneralQuery,
} from './api.ts'
import { Frame } from './Frame.tsx'
import { MembersRedirect } from './MembersRedirect.tsx'
import { retentionDirty, retentionProblem } from './model.ts'

import styles from './Settings.module.css'

/** What the workspace's builds and sites take up, by kind and by project, and its default retention. */
export function WorkspaceStoragePage() {
  const { workspace } = useParams({ from: '/workspaces/$workspace/settings/storage' })
  useDocumentTitle('Storage and retention', workspace)
  const { data, error, refetch } = useQuery(storageQuery(workspace))
  const general = useQuery(workspaceGeneralQuery(workspace))

  return (
    <Frame
      workspace={{ slug: workspace, name: general.data?.name ?? workspace }}
      page="Storage and retention"
      loading={!data}
      error={error}
      onRetry={() => void refetch()}
      notFound="This workspace doesn't exist"
      forbidden={data && !data.canManage ? <MembersRedirect workspace={workspace} /> : null}
    >
      {data ? (
        <>
          <SettingsSection
            title={
              <>
                Storage used <Text tone="secondary">{formatBytes(data.totalBytes)}</Text>
              </>
            }
            description={`${fileCount(data.totalFiles)}. Identical files are stored once, across builds and projects, so these add up to more than the total.`}
          >
            {kindRows(data).map((k) => (
              <SettingsRow
                key={k.kind}
                label={k.label}
                detail={
                  k.versions === undefined
                    ? fileCount(k.files)
                    : `${fileCount(k.files)}, ${k.versions} ${k.versions === 1 ? 'version' : 'versions'}`
                }
              >
                <span className={styles.usage}>
                  <span className={styles.barTrack} aria-hidden="true">
                    <span
                      className={styles.barFill}
                      style={{ display: 'block', width: `${k.share * 100}%` }}
                    />
                  </span>
                  <Text className={styles.num}>{formatBytes(k.bytes)}</Text>
                </span>
              </SettingsRow>
            ))}
          </SettingsSection>

          <SettingsSection title="By project" bare={data.projects.length === 0}>
            {data.projects.length === 0 ? (
              <EmptyState icon={<HardDriveIcon />} size="section" title="Nothing stored yet">
                Upload a build to see its size here.
              </EmptyState>
            ) : (
              projectRows(data).map((t) => (
                <SettingsRow key={t.slug}>
                  <Link
                    to="/$workspace/$project/settings/general"
                    params={{ workspace, project: t.slug }}
                    hash="retention"
                    className={styles.projectLink}
                  >
                    <Avatar
                      type="project"
                      aria-hidden
                      slug={t.slug}
                      name={t.name}
                      color={t.color}
                      icon={t.icon}
                      size={24}
                    />
                    <Text>{t.name}</Text>
                  </Link>
                  <span className={styles.usage}>
                    <span className={styles.barTrack} aria-hidden="true">
                      <span
                        className={styles.barFill}
                        style={{ display: 'block', width: `${Math.max(t.share * 100, 1)}%` }}
                      />
                    </span>
                    <Text className={styles.num}>{formatBytes(t.bytes)}</Text>
                  </span>
                  <Text variant="small" tone="tertiary">
                    {dayCount(t.retentionDays)}
                  </Text>
                </SettingsRow>
              ))
            )}
          </SettingsSection>

          <RetentionSection
            key={workspace}
            workspace={workspace}
            saved={data.defaultRetentionDays}
            canManage={data.canManage}
          />
        </>
      ) : null}
    </Frame>
  )
}

function RetentionSection({ workspace, saved, canManage }: RetentionSection.Props) {
  const save = useSaveWorkspaceSettings(workspace)
  const draft = useDraft({ days: String(saved) })
  const text = draft.values.days
  const [showProblem, setShowProblem] = useState(false)
  const problem = showProblem ? retentionProblem(text) : null
  const dirty = retentionDirty(saved, text)
  const keepFocus = useFocusAfterSave(dirty)

  function submit(e: FormEvent) {
    e.preventDefault()
    setShowProblem(true)
    if (retentionProblem(text) || !dirty) return
    save.mutate(
      { retentionDays: Number(text.trim()) },
      {
        onSuccess: () => {
          draft.settle(draft.values)
          setShowProblem(false)
          toast('Saved')
        },
      },
    )
  }

  return (
    <form
      {...keepFocus}
      onSubmit={submit}
      noValidate
      aria-labelledby="retention"
      className={styles.form}
    >
      <SettingsSection
        title={<span id="retention">Retention</span>}
        description="Builds and hosted site versions expire after their project's retention. Each project can set its own in its settings."
      >
        <SettingsRow
          label="Default for new projects"
          detail="Existing projects keep their own setting."
        >
          <NumberField
            className={styles.daysField}
            label="Default retention in days"
            hideLabel
            name="retentionDays"
            unit="days"
            step={1}
            value={numberOf(text)}
            disabled={!canManage}
            error={problem ?? undefined}
            onValueChange={(next) => draft.edit({ days: textOf(next) })}
          />
        </SettingsRow>
        <SettingsRow
          label="Never deleted"
          detail="The newest approved build on the default branch for each build name (it is the baseline), and any site version a live branch link serves."
        />
        <SettingsRow
          label="Unused files"
          detail="A file nothing refers to any more is deleted 24 hours later, after CirCI checks again that no new upload claimed it."
        />
      </SettingsSection>
      {save.error ? <Banner tone="danger">{save.error.message}</Banner> : null}
      {canManage ? (
        <div className={styles.footer} data-save-bar="" data-clean={dirty ? undefined : ''}>
          <Button
            variant="ghost"
            disabled={!dirty || save.isPending}
            onClick={() => {
              draft.discard()
              setShowProblem(false)
              save.reset()
            }}
          >
            Discard
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>
            Save changes
          </Button>
        </div>
      ) : null}
    </form>
  )
}

namespace RetentionSection {
  export interface Props {
    workspace: string
    saved: number
    canManage: boolean
  }
}
