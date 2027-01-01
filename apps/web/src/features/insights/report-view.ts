import type { InsightsReport } from './api.ts'

/** Brings a report's card to the top of the page; without one (Overview), the top itself. */
export function showReport(report: InsightsReport | undefined): void {
  if (report === undefined) document.querySelector('#content')?.scrollTo({ top: 0 })
  else
    document
      .querySelector(`[data-report="${report}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'instant' })
}
