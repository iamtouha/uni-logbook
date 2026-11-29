// The master CV's style: the design's defaults with this CV's own choices on
// top. Each knob shows the design's default and can be reset to it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CV_ACCENTS,
  CV_DESIGNS,
  CV_FONT_STACKS,
  CV_FONTS,
  resolveTheme,
  type Cv,
  type CvDatePosition,
  type CvMargins,
  type CvSpacing,
  type CvTheme,
} from '@uni/core/shared'
import { errorMessage, mutate } from '../lib/api.ts'
import { Button, cx, ErrorText, Segmented, Select } from '../ui/controls.tsx'
import { IconRefresh } from '../ui/icons.tsx'

const SIZES = [8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13]

export function StyleInspector({ cv }: { cv: Cv }) {
  const design = CV_DESIGNS[cv.layout]
  const d = design.defaults
  const own = cv.theme
  const t = resolveTheme(cv.layout, own)
  const [error, setError] = useState<string | null>(null)
  const set = (theme: CvTheme) =>
    void mutate('cv:update', { id: cv.id, patch: { theme } }).then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  const reset = (key: keyof CvTheme) => (own[key] != null ? () => set({ [key]: null }) : undefined)
  const anyOwn = Object.values(own).some((v) => v != null)
  const def = (same: boolean) => (same ? ' (default)' : '')

  return (
    <section aria-label="Style" className="shrink-0 border-b border-line bg-surface-2">
      <div className="flex h-8 items-center gap-2 border-b border-line px-3 text-[11px]">
        <span className="font-semibold text-ink-2">Style</span>
        <span className="truncate text-ink-3">{design.description}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 p-3 text-xs">
        <Knob label="Accent" onReset={reset('accent')} wide>
          <AccentPicker value={t.accent} onChange={(accent) => set({ accent })} />
        </Knob>
        <Knob label="Font" onReset={reset('font')}>
          <Select
            aria-label="Font"
            value={t.font}
            onChange={(e) => set({ font: e.target.value as CvTheme['font'] })}
            className="h-6 text-xs"
          >
            {CV_FONTS.map((f) => (
              <option key={f} value={f}>
                {CV_FONT_STACKS[f].label}
                {def(f === d.font)}
              </option>
            ))}
          </Select>
        </Knob>
        <Knob label="Size" onReset={reset('size')}>
          <Select
            aria-label="Font size"
            value={String(t.size)}
            onChange={(e) => set({ size: Number(e.target.value) })}
            className="h-6 text-xs"
          >
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s} pt{def(s === d.size)}
              </option>
            ))}
          </Select>
        </Knob>
        <Knob label="Spacing" onReset={reset('spacing')}>
          <Segmented<CvSpacing>
            label="Spacing"
            size="sm"
            value={t.spacing}
            onChange={(spacing) => set({ spacing })}
            options={[
              { value: 'tight', label: 'Tight' },
              { value: 'normal', label: 'Normal' },
              { value: 'relaxed', label: 'Relaxed' },
            ]}
          />
        </Knob>
        <Knob label="Margins" onReset={reset('margins')}>
          <Segmented<CvMargins>
            label="Margins"
            size="sm"
            value={t.margins}
            onChange={(margins) => set({ margins })}
            options={[
              { value: 'narrow', label: 'Narrow' },
              { value: 'normal', label: 'Normal' },
              { value: 'wide', label: 'Wide' },
            ]}
          />
        </Knob>
        <Knob label="Dates" onReset={reset('dates')}>
          <Segmented<CvDatePosition>
            label="Dates"
            size="sm"
            value={t.dates}
            onChange={(dates) => set({ dates })}
            options={[
              { value: 'right', label: 'Right' },
              { value: 'left', label: 'Left column' },
            ]}
          />
        </Knob>
        {anyOwn && (
          <Button
            size="sm"
            className="col-span-2 justify-self-start"
            onClick={() =>
              set({
                accent: null,
                font: null,
                size: null,
                spacing: null,
                margins: null,
                dates: null,
              })
            }
          >
            Reset to {design.label}
          </Button>
        )}
        {error && (
          <div className="col-span-2">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </div>
    </section>
  )
}

function Knob({
  label,
  onReset,
  wide,
  children,
}: {
  label: string
  onReset?: () => void
  /** Spans both columns. */
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', wide && 'col-span-2')}>
      <div className="flex h-4 items-center gap-1 text-ink-2">
        <span className="flex-1">{label}</span>
        {onReset && (
          <button
            type="button"
            title={`Reset ${label.toLowerCase()} to the design’s default`}
            aria-label={`Reset ${label.toLowerCase()}`}
            onClick={onReset}
            className="rounded p-0.5 text-ink-3 hover:bg-fill hover:text-ink"
          >
            <IconRefresh size={12} />
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

/** Swatches plus a colour well; the well writes after the picker settles. */
function AccentPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  // Only while a pick waits to be written; otherwise the saved value shows.
  const [draft, setDraft] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const lower = value.toLowerCase()
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {CV_ACCENTS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Accent ${c}`}
          aria-pressed={lower === c}
          onClick={() => onChange(c)}
          className={cx(
            'size-[18px] rounded-full border border-line-strong',
            lower === c && 'ring-2 ring-accent ring-offset-1 ring-offset-surface-2',
          )}
          style={{ background: c }}
        />
      ))}
      <input
        type="color"
        aria-label="Custom accent colour"
        value={draft ?? value}
        onChange={(e) => {
          const hex = e.target.value
          setDraft(hex)
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(() => {
            setDraft(null)
            onChange(hex)
          }, 400)
        }}
        className="h-[20px] w-7 cursor-pointer rounded border border-line-strong bg-transparent p-0"
      />
    </div>
  )
}
