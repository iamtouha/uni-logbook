// Draws CV Markdown (core's safe subset) as React elements: no HTML strings.
import { parseMarkdown, type MdInline } from '@uni/core/shared'
import { cx } from './controls.tsx'
import { IconInfo } from './icons.tsx'

function Inline({ parts }: { parts: MdInline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        let node = <>{p.text}</>
        if (p.italic) node = <em>{node}</em>
        if (p.bold) node = <strong className="font-semibold">{node}</strong>
        if (p.href) {
          node = (
            <a href={p.href} target="_blank" rel="noreferrer">
              {node}
            </a>
          )
        }
        return <span key={i}>{node}</span>
      })}
    </>
  )
}

export function Markdown({
  text,
  className,
}: {
  text: string | null | undefined
  className?: string
}) {
  const blocks = parseMarkdown(text)
  if (blocks.length === 0) return null
  return (
    <div className={cx('flex flex-col gap-1 leading-snug', className)}>
      {blocks.map((b, i) =>
        b.type === 'p' ? (
          <p key={i} className="m-0">
            {b.lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                <Inline parts={l} />
              </span>
            ))}
          </p>
        ) : (
          <ul key={i} className="m-0 flex list-none flex-col gap-0.5 p-0">
            {b.items.map((item, j) => (
              <li key={j} className="flex gap-1.5">
                <span aria-hidden="true" className="text-ink-3">
                  •
                </span>
                <span>
                  <Inline parts={item} />
                </span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/** The ⓘ next to a Markdown field: what can be written, on hover or focus. */
export function MarkdownHint() {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label="Markdown help"
        className="inline-flex size-4 items-center justify-center rounded-full text-ink-3 hover:text-ink focus:text-ink"
      >
        <IconInfo size={13} />
      </button>
      <span
        role="tooltip"
        className="invisible absolute top-5 left-0 z-20 flex w-72 flex-col gap-1 rounded-lg border border-line bg-surface px-3 py-2.5 text-xs leading-relaxed text-ink opacity-0 shadow-[0_6px_20px_rgba(0,0,0,.16)] transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        <strong className="font-semibold">Writing in Markdown</strong>
        <span>
          <code className="rounded bg-surface-3 px-1 font-mono">- item</code> starts a bullet (one
          per line)
        </span>
        <span>
          <code className="rounded bg-surface-3 px-1 font-mono">**bold**</code> and{' '}
          <code className="rounded bg-surface-3 px-1 font-mono">*italic*</code>
        </span>
        <span>
          <code className="rounded bg-surface-3 px-1 font-mono">[text](https://…)</code> makes a
          link
        </span>
        <span>A blank line starts a new paragraph.</span>
        <span className="text-ink-3">Headings, images and HTML are ignored in the CV.</span>
      </span>
    </span>
  )
}
