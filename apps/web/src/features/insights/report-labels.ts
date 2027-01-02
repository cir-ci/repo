import type { InsightsReport } from './api.ts'

const LABELS: Record<InsightsReport, string> = {
  speed: 'Review speed',
  outcomes: 'Outcomes',
  waiting: 'Waiting for review',
  flaky: 'Flaky screenshots',
  projects: 'Projects',
  reviewers: 'Reviewer load',
}

/** A report's name in the next design's drawer and header; the overview without one. */
export const reportLabel = (report: InsightsReport | undefined): string =>
  report ? LABELS[report] : 'Overview'
