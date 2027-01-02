import { Fragment } from 'react'

import { type Mention, splitMentions } from './mentions.ts'

/** A comment's words, with the people it mentions by their names and not by the handle that was typed. */
export function MentionText({ body, members, mentionClass }: MentionText.Props) {
  return (
    <>
      {splitMentions(body, members).map((piece) =>
        piece.member ? (
          <span key={piece.at} className={mentionClass} data-mention="" title={piece.member.name}>
            @{piece.member.name}
          </span>
        ) : (
          <Fragment key={piece.at}>{piece.text}</Fragment>
        ),
      )}
    </>
  )
}

export namespace MentionText {
  export interface Props {
    body: string
    members: readonly Mention.Member[]
    /** How a mention is set off from the words around it. */
    mentionClass: string | undefined
  }
}
