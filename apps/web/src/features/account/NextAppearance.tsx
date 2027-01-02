import { ColorSchemeControl, SettingsRow, SettingsSection, Switch } from '@circi/ui'

import { useNextReviewStore } from '#lib/stores/next-review-store.ts'

/** The next design's Appearance: the theme as one control, and how the review of a build is drawn. */
export default function NextAppearance() {
  const { names, outlines, change } = useNextReviewStore()
  return (
    <>
      <SettingsSection title="Theme">
        <SettingsRow
          label="Color theme"
          detail="System follows your computer. Kept in this browser."
        >
          <ColorSchemeControl />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Build review">
        <SettingsRow>
          <Switch
            label="Show screenshot names"
            description="The strip beside the images lists names and percentages, not only footprints."
            checked={names}
            onCheckedChange={(next) => change({ names: next })}
          />
        </SettingsRow>
        <SettingsRow>
          <Switch
            label="Outline changed areas"
            description="Draws a thin box around each area that differs, on both images."
            checked={outlines}
            onCheckedChange={(next) => change({ outlines: next })}
          />
        </SettingsRow>
      </SettingsSection>
    </>
  )
}
