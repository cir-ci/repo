/** A build's heading: `Build #148`, with its name after it unless it is the usual "default" one. */
export const buildTitle = (number: number, name?: string): string =>
  name && name !== 'default' ? `Build #${number} · ${name}` : `Build #${number}`

/**
 * A build as the next design's lists name it: `#148 Redesign the checkout`, from its pull request or
 * commit. Without a title (an older build) it is `Build #148`.
 */
export const buildHeading = (number: number, title: string | null | undefined): string =>
  title ? `#${number} ${title}` : `Build #${number}`
