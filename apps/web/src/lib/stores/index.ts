import { DISPLAY_KEY } from '#features/builds/list/display-options.ts'
import { NEXT_DISPLAY_KEY } from '#features/builds/next/list/display.ts'
import { useReplyStore } from '#features/inbox/reply-store.ts'
import { useNudgedStore } from '#features/reviews/nudged-store.ts'
import { useHandledStore } from '#features/triage/handled-store.ts'
import { DRAWER_KEY } from '#lib/forget-private.ts'

import { useDisplayStore } from './display-store.ts'
import { useDrawerStore } from './drawer-store.ts'
import { useFailedDecisionsStore } from './failed-decisions-store.ts'
import { useListPlaceStore } from './list-place-store.ts'
import { useListStore } from './list-store.ts'
import { useLiveStore } from './live-store.ts'
import { useNextDisplayStore } from './next-display-store.ts'
import { NEXT_REVIEW_KEY, useNextReviewStore } from './next-review-store.ts'
import { useOverlayStore } from './overlay-store.ts'
import { PANES_KEY, usePaneStore } from './pane-store.ts'
import { PWA_KEY, usePwaStore } from './pwa-store.ts'
import { RECENT_SEARCHES_KEY, useRecentSearchesStore } from './recent-searches-store.ts'
import { RECENT_KEY, useRecentStore } from './recent-store.ts'
import { useReviewQueueStore } from './review-queue-store.ts'
import { useSelectionStore } from './selection-store.ts'
import { SETTINGS_RETURN_KEY, useSettingsReturnStore } from './settings-return-store.ts'
import { useSetupStore } from './setup-store.ts'
import { useShortcutStore } from './shortcut-store.ts'
import { SINGLE_KEY_KEY, useSingleKeyStore } from './single-key-store.ts'
import { TABS_KEY, useTabStore } from './tab-store.ts'
import { useToastStore } from './toast-store.ts'
import { useWorkspaceStore } from './workspace-store.ts'

/** Puts every store back to its initial state; tests call it so state never leaks between them. */
export function resetStores(): void {
  useShortcutStore.getState().reset()
  useOverlayStore.getState().reset()
  useListStore.getState().reset()
  useSelectionStore.getState().reset()
  useReplyStore.getState().reset()
  useNudgedStore.getState().reset()
  useHandledStore.getState().reset()
  useLiveStore.getState().reset()
  useWorkspaceStore.getState().reset()
  useToastStore.getState().reset()
  useSetupStore.getState().reset()
  try {
    localStorage.removeItem(RECENT_KEY)
  } catch {
    // No storage to clear.
  }
  useRecentStore.getState().reset()
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY)
  } catch {
    // No storage to clear.
  }
  useRecentSearchesStore.getState().reset()
  try {
    sessionStorage.removeItem(SETTINGS_RETURN_KEY)
  } catch {
    // No storage to clear.
  }
  useSettingsReturnStore.getState().reset()
  try {
    localStorage.removeItem(DISPLAY_KEY)
  } catch {
    // No storage to clear.
  }
  useDisplayStore.getState().reset()
  try {
    localStorage.removeItem(NEXT_DISPLAY_KEY)
  } catch {
    // No storage to clear.
  }
  useNextDisplayStore.getState().reset()
  try {
    localStorage.removeItem(NEXT_REVIEW_KEY)
  } catch {
    // No storage to clear.
  }
  useNextReviewStore.getState().reset()
  useFailedDecisionsStore.getState().reset()
  useListPlaceStore.getState().reset()
  useReviewQueueStore.getState().reset()
  try {
    localStorage.removeItem(PANES_KEY)
  } catch {
    // No storage to clear.
  }
  usePaneStore.getState().reset()
  try {
    localStorage.removeItem(DRAWER_KEY)
  } catch {
    // No storage to clear.
  }
  useDrawerStore.getState().reset()
  try {
    localStorage.removeItem(PWA_KEY)
  } catch {
    // No storage to clear.
  }
  usePwaStore.getState().reset()
  try {
    localStorage.removeItem(TABS_KEY)
  } catch {
    // No storage to clear.
  }
  useTabStore.getState().reset()
  try {
    localStorage.removeItem(SINGLE_KEY_KEY)
  } catch {
    // No storage to clear.
  }
  useSingleKeyStore.getState().reset()
}
