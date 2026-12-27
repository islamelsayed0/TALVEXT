import type { InlineNode, MarkdownBlock } from '@/lib/articles/markdown'

/**
 * Renders parsed article markdown as React elements. There is no HTML
 * string anywhere in this pipeline: the parser (src/lib/articles/markdown)
 * produced a typed structure, and everything below becomes text nodes that
 * React escapes. Links open in the same tab when they point inside the app
 * and in a new one when they leave it.
 *
 * This is the one place in the app where someone reads at length, so it is
 * set as a page of text rather than as interface: a 17px body with open
 * leading, a column the caller keeps to about 70 letters, headings that sit
 * closer to what they introduce than to what came before, and numbered
 * steps whose numbers are as legible as their words. A link is underlined,
 * always, because a link inside a sentence may not be marked by color alone.
 */

const LINK =
  'text-accent-text underline decoration-accent-text/55 underline-offset-[3px] hover:decoration-current'
const INLINE_CODE =
  'rounded-md border border-border bg-field px-1.5 py-0.5 font-mono text-[0.86em] text-field-text'

function Inlines({ nodes }: { nodes: InlineNode[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.kind) {
          case 'strong':
            return (
              <strong key={i} className="font-semibold text-foreground">
                {node.text}
              </strong>
            )
          case 'em':
            return <em key={i}>{node.text}</em>
          case 'code':
            return (
              <code key={i} className={INLINE_CODE}>
                {node.text}
              </code>
            )
          case 'link': {
            const external = !node.href.startsWith('/')
            return (
              <a
                key={i}
                href={node.href}
                className={LINK}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
              >
                {node.text}
                {external ? (
                  <span className="sr-only"> (opens in a new tab)</span>
                ) : null}
              </a>
            )
          }
          default:
            return <span key={i}>{node.text}</span>
        }
      })}
    </>
  )
}

/** Space above each block. A heading takes more room above than below, so
 * it reads as the start of what follows. The first block takes none. */
const GAP = 'mt-5 first:mt-0'
const HEADING: Record<2 | 3 | 4, string> = {
  2: 'mt-11 first:mt-0 font-display text-[27px] font-normal leading-[1.2] tracking-[-0.02em] text-balance text-foreground',
  3: 'mt-9 first:mt-0 font-display text-[21px] font-normal leading-[1.25] tracking-[-0.012em] text-balance text-foreground',
  4: 'mt-7 first:mt-0 text-[17px] font-semibold leading-[1.4] text-foreground',
}
const LIST = 'flex flex-col gap-2.5 pl-7 marker:text-foreground [&>li]:pl-1.5'

export function MarkdownView({ blocks }: { blocks: MarkdownBlock[] }) {
  return (
    <div className="text-[17px] leading-[1.7] text-pretty text-secondary-foreground max-sm:text-[16.5px]">
      {blocks.map((block, i) => {
        switch (block.kind) {
          case 'heading': {
            const H = `h${block.level}` as 'h2' | 'h3' | 'h4'
            return (
              <H key={i} className={HEADING[block.level]}>
                <Inlines nodes={block.inlines} />
              </H>
            )
          }
          case 'list':
            return block.ordered ? (
              <ol
                key={i}
                className={`${GAP} ${LIST} list-decimal marker:font-medium marker:tabular-nums`}
              >
                {block.items.map((item, j) => (
                  <li key={j}>
                    <Inlines nodes={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={i} className={`${GAP} ${LIST} list-disc`}>
                {block.items.map((item, j) => (
                  <li key={j}>
                    <Inlines nodes={item} />
                  </li>
                ))}
              </ul>
            )
          case 'blockquote':
            return (
              <blockquote
                key={i}
                className={`${GAP} border-l-2 border-(--toggle-border) pl-5 text-foreground`}
              >
                <Inlines nodes={block.inlines} />
              </blockquote>
            )
          case 'codeblock':
            return (
              // A long line wraps rather than scrolls sideways: a scrolling
              // box inside the text would need to be a keyboard stop of its
              // own, and on a phone it hides the end of a command.
              <pre
                key={i}
                className={`${GAP} rounded-[14px] border border-border bg-field p-4 font-mono text-[14px] leading-[1.65] whitespace-pre-wrap text-field-text [overflow-wrap:anywhere]`}
              >
                {block.text}
              </pre>
            )
          default:
            return (
              <p key={i} className={GAP}>
                <Inlines nodes={block.inlines} />
              </p>
            )
        }
      })}
    </div>
  )
}
