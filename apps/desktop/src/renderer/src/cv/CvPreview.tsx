// Live CV preview: the same HTML the PDF is printed from, in a sandboxed
// frame (no scripts), scaled to the panel's width.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CV_DESIGNS, renderCvHtml, type CvModel } from '@uni/core/shared'

/** CSS px of the paper width at 96 dpi. */
const PAGE_PX = { a4: 794, letter: 816 } as const
const PAGE_H = { a4: 1123, letter: 1056 } as const

export function CvPreview({
  model,
  note,
  above,
}: {
  model: CvModel | undefined
  note?: string
  /** Shown above the preview in the same column (the master's Style panel). */
  above?: ReactNode
}) {
  const html = useMemo(() => (model ? renderCvHtml(model) : ''), [model])
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [width, setWidth] = useState(380)
  const [height, setHeight] = useState(1123)
  const paper = model?.paper ?? 'a4'
  const pageW = PAGE_PX[paper]
  const scale = width / pageW

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth - 32)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const measure = () => {
    const doc = frame.current?.contentDocument
    if (doc) setHeight(Math.max(PAGE_H[paper], doc.documentElement.scrollHeight))
  }
  const pages = Math.max(1, Math.ceil(height / PAGE_H[paper]))

  return (
    <aside
      aria-label="Preview"
      className="flex w-[420px] shrink-0 flex-col border-l border-line bg-surface-3"
    >
      {above}
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line px-3 text-[11px] text-ink-3">
        <span className="font-semibold text-ink-2">Preview</span>
        <span>
          {model ? `${CV_DESIGNS[model.layout].label} · ` : ''}
          {paper === 'a4' ? 'A4' : 'US Letter'} · {pages} {pages === 1 ? 'page' : 'pages'}
        </span>
        <span className="flex-1" />
        {note && <span className="truncate">{note}</span>}
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto p-4">
        {model && (
          <div
            className="overflow-hidden bg-white shadow-[0_1px_3px_rgba(0,0,0,.18)]"
            style={{ width, height: height * scale }}
          >
            <iframe
              ref={frame}
              title="CV preview"
              // Same origin only so the height can be read; scripts stay off.
              sandbox="allow-same-origin"
              srcDoc={html}
              onLoad={measure}
              style={{
                width: pageW,
                height,
                border: 0,
                transform: `scale(${scale})`,
                transformOrigin: '0 0',
              }}
            />
          </div>
        )}
      </div>
    </aside>
  )
}
