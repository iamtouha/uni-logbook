// Native macOS-style controls: compact push buttons, segmented controls,
// grouped forms and sheets that drop from the toolbar.
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'push' | 'primary' | 'plain' | 'danger'
  size?: 'sm' | 'md'
}

export function Button({ variant = 'push', size = 'md', className, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md whitespace-nowrap disabled:opacity-45',
        size === 'md' ? 'h-[26px] px-2.5 text-[13px]' : 'h-[22px] px-2 text-xs',
        variant === 'push' &&
          'border border-[#c9c9ce] bg-white text-ink shadow-[0_.5px_1px_rgba(0,0,0,.06)] active:bg-[#f0f0f2]',
        variant === 'primary' &&
          'border border-[#2a52c0] bg-accent font-medium text-white active:bg-[#2a52c0]',
        variant === 'danger' &&
          'border border-[#c9c9ce] bg-white text-[#c0261c] shadow-[0_.5px_1px_rgba(0,0,0,.06)]',
        variant === 'plain' && 'text-accent hover:underline',
        className,
      )}
      {...rest}
    />
  )
}

export function IconButton({
  label,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-black/5 active:bg-black/10 disabled:opacity-40',
        className,
      )}
      {...rest}
    />
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
}: {
  options: { value: T; label: ReactNode; disabled?: boolean }[]
  value: T
  onChange: (v: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-[7px] bg-[#e6e6e9] p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-[5px] px-2.5 whitespace-nowrap disabled:opacity-40',
            size === 'md' ? 'h-[22px] text-xs' : 'h-[18px] text-[11px]',
            o.value === value && 'bg-white font-medium shadow-[0_1px_2px_rgba(0,0,0,.12)]',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const inputClass =
  'h-[24px] min-w-0 rounded-[5px] border border-[#c9c9ce] bg-white px-1.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-3 focus:ring-accent/25 disabled:bg-[#f5f5f7] disabled:text-ink-3 selectable'

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(inputClass, className)} {...rest} />
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cx(inputClass, 'h-auto min-h-16 py-1 leading-snug', className)}
      {...rest}
    />
  )
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(inputClass, 'pr-6', className)} {...rest} />
}

export function Checkbox({
  label,
  hint,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="inline-flex items-start gap-1.5 text-[13px]">
      <input type="checkbox" className="mt-[3px] accent-accent" {...rest} />
      <span className="flex flex-col">
        <span>{label}</span>
        {hint && <span className="text-xs text-ink-3">{hint}</span>}
      </span>
    </label>
  )
}

/** Label + control row of an inset form group. */
export function FormRow({
  label,
  children,
  hint,
  htmlFor,
}: {
  label: ReactNode
  children: ReactNode
  hint?: ReactNode
  htmlFor?: string
}) {
  return (
    <div className="flex items-start gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0">
      <label htmlFor={htmlFor} className="w-40 shrink-0 pt-[3px] text-ink-2">
        {label}
      </label>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {children}
        {hint && <span className="text-xs text-ink-3">{hint}</span>}
      </div>
    </div>
  )
}

export function Group({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cx('flex flex-col gap-1.5', className)}>
      {(title || actions) && (
        <div className="mx-1 flex min-h-[22px] items-center gap-2">
          {title && <h2 className="m-0 flex-1 text-[13px] font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      <div className="rounded-lg border border-[#e0e0e4] bg-white">{children}</div>
    </section>
  )
}

export function Tag({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex h-[18px] items-center rounded bg-[#e8edfb] px-1.5 font-mono text-[11px] whitespace-nowrap text-[#1f3f99]"
    >
      {children}
    </span>
  )
}

export function Badge({
  tone,
  children,
}: {
  tone: 'green' | 'amber' | 'gray' | 'blue' | 'red' | 'orange'
  children: ReactNode
}) {
  const tones = {
    green: 'bg-[#e3f3e8] text-[#1a6b3c]',
    amber: 'border border-dashed border-[#c98a2b] bg-[#fff4e0] text-[#8a4b00]',
    gray: 'bg-[#ededf0] text-ink-2',
    blue: 'bg-[#e3eafb] text-[#1f3f99]',
    red: 'bg-[#fdeaea] text-[#a1201a]',
    orange: 'bg-[#ffebd6] text-[#8f4300]',
  }
  return (
    <span
      className={cx(
        'inline-flex h-[18px] items-center rounded px-1.5 text-[11px] font-semibold whitespace-nowrap',
        tones[tone],
      )}
    >
      {children}
    </span>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p role="alert" className="m-0 text-xs text-[#c0261c]">
      {children}
    </p>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <p className="m-0 text-[15px] font-semibold">{title}</p>
      {children && <div className="max-w-md text-ink-3">{children}</div>}
    </div>
  )
}

/** Window toolbar under the hidden-inset title bar; empty space drags the window. */
export function Toolbar({ children }: { children: ReactNode }) {
  return (
    <header className="drag flex h-[52px] shrink-0 items-center gap-1.5 border-b border-[#dcdce0] bg-toolbar pr-3 pl-4">
      {children}
    </header>
  )
}

export function ToolbarTitle({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="mr-auto flex min-w-0 flex-col">
      <h1 className="m-0 truncate text-[15px] font-semibold">{title}</h1>
      {subtitle && <span className="truncate text-[11px] text-ink-3">{subtitle}</span>}
    </div>
  )
}

/** A modal sheet that drops from the top of the window. */
export function Sheet({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 560,
}: {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  if (!open) return null
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      style={{ width }}
      className="sheet m-0 mx-auto mt-[52px] flex max-h-[calc(100vh-80px)] flex-col rounded-b-xl border border-t-0 border-[#c9c9ce] bg-white p-0 text-ink shadow-[0_18px_48px_rgba(0,0,0,.22),0_2px_8px_rgba(0,0,0,.08)]"
    >
      <div className="flex flex-col gap-0.5 px-5 pt-4 pb-3">
        <h2 id={titleId} className="m-0 text-[15px] font-semibold">
          {title}
        </h2>
        {subtitle && <span className="text-ink-2">{subtitle}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5">{children}</div>
      {footer && <div className="flex items-center gap-2 px-5 pt-3.5 pb-4">{footer}</div>}
    </dialog>
  )
}

export function ConfirmSheet({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
  busy,
}: {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
}) {
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy} autoFocus>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-ink-2">{message}</div>
    </Sheet>
  )
}

export { cx }
