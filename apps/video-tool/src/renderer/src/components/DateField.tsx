import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { PopoverSurface } from './PopoverSurface'

const dateValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export function parseCalendarDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)
  return dateValue(date) === value ? date : null
}
export function DateField({
  value,
  onChange,
  ariaLabel = 'Date',
  id,
  disabled = false,
  className = '',
}: {
  value: string
  onChange(value: string): void
  ariaLabel?: string
  id?: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(value)
  const [month, setMonth] = useState(() => parseCalendarDate(value) ?? new Date())
  const [invalid, setInvalid] = useState(false)
  const [activeDate, setActiveDate] = useState(value || dateValue(new Date()))
  const calendarRef = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const errorId = useId()
  const chinese = /[\u3400-\u9fff]/u.test(ariaLabel)
  useEffect(() => {
    setText(value)
    setInvalid(false)
  }, [value])
  const commit = (next: string) => {
    setText(next)
    setInvalid(false)
    if (open) {
      setOpen(false)
      anchor.current?.focus({ preventScroll: true })
    }
    onChange(next)
    if (next) {
      const selectedDate = parseCalendarDate(next)
      if (selectedDate) setMonth(selectedDate)
      setActiveDate(next)
    }
  }
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12)
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() =>
      calendarRef.current
        ?.querySelector<HTMLButtonElement>(`[data-date="${activeDate}"]`)
        ?.focus({ preventScroll: true }),
    )
    return () => cancelAnimationFrame(frame)
  }, [open, activeDate])
  const moveTo = (date: Date) => {
    setMonth(date)
    setActiveDate(dateValue(date))
  }
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12).getDate()
  return (
    <div
      className={`date-field ${className}`}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Tab' || !open || !calendarRef.current?.contains(event.target as Node)) return
        setOpen(false)
        anchor.current?.focus({ preventScroll: true })
      }}
    >
      <input
        id={id}
        type="text"
        inputMode="numeric"
        placeholder="YYYY-MM-DD"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        disabled={disabled}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onInput={(event) => {
          const candidate = event.currentTarget.value
          setText(candidate)
          setInvalid(Boolean(candidate && !parseCalendarDate(candidate)))
        }}
        onBlur={(event) => {
          const candidate = event.currentTarget.value
          setText(candidate)
          if (!candidate || parseCalendarDate(candidate)) {
            setInvalid(false)
            if (candidate !== value) onChange(candidate)
          } else setInvalid(true)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault()
            if (!text || parseCalendarDate(text)) commit(text)
            else setInvalid(true)
          }
        }}
      />
      <button
        type="button"
        ref={anchor}
        aria-label={chinese ? `${ariaLabel}，打开日历` : `${ariaLabel}, open calendar`}
        aria-controls={panelId}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          const initial = parseCalendarDate(value) ?? new Date()
          setMonth(initial)
          setActiveDate(dateValue(initial))
          setOpen(!open)
        }}
      >
        <CalendarDays size={16} />
      </button>
      {invalid ? (
        <span className="date-field-error" id={errorId} role="status">
          {chinese ? '请输入有效日期（YYYY-MM-DD）' : 'Enter a valid date (YYYY-MM-DD)'}
        </span>
      ) : null}
      {open ? (
        <PopoverSurface
          anchor={anchor}
          panelRef={calendarRef}
          id={panelId}
          role="dialog"
          label={ariaLabel}
          onClose={() => setOpen(false)}
          className="date-field-calendar"
        >
          <div className="date-field-heading">
            <button
              type="button"
              aria-label={chinese ? '上个月' : 'Previous month'}
              onClick={() => moveTo(new Date(month.getFullYear(), month.getMonth() - 1, 1, 12))}
            >
              <ChevronLeft size={16} />
            </button>
            <strong>{month.toLocaleDateString(chinese ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'long' })}</strong>
            <button
              type="button"
              aria-label={chinese ? '下个月' : 'Next month'}
              onClick={() => moveTo(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="date-field-grid">
            {(chinese ? ['一', '二', '三', '四', '五', '六', '日'] : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']).map(
              (day) => (
                <span key={day}>{day}</span>
              ),
            )}
            {Array.from({ length: chinese ? (first.getDay() + 6) % 7 : first.getDay() }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: These immutable empty weekday offsets have no state or identities.
              <span key={`blank-${index}`} />
            ))}
            {Array.from({ length: days }, (_, index) => {
              const date = dateValue(new Date(month.getFullYear(), month.getMonth(), index + 1, 12))
              return (
                <button
                  type="button"
                  key={date}
                  aria-label={date}
                  data-date={date}
                  tabIndex={date === activeDate ? 0 : -1}
                  aria-pressed={date === value}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commit(date)
                      return
                    }
                    const current = parseCalendarDate(date)
                    if (!current) return
                    const step = (
                      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>
                    )[event.key]
                    if (step !== undefined) {
                      event.preventDefault()
                      current.setDate(current.getDate() + step)
                      moveTo(current)
                    } else if (event.key === 'Home' || event.key === 'End') {
                      event.preventDefault()
                      const day = chinese ? (current.getDay() + 6) % 7 : current.getDay()
                      current.setDate(current.getDate() + (event.key === 'Home' ? -day : 6 - day))
                      moveTo(current)
                    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
                      event.preventDefault()
                      const monthOffset = event.key === 'PageUp' ? -1 : 1
                      const day = current.getDate()
                      const target = new Date(current.getFullYear(), current.getMonth() + monthOffset, 1, 12)
                      target.setDate(Math.min(day, new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()))
                      moveTo(target)
                    }
                  }}
                  onClick={() => commit(date)}
                >
                  <span>{index + 1}</span>
                </button>
              )
            })}
          </div>
          <div className="date-field-footer">
            <button type="button" onClick={() => commit(dateValue(new Date()))}>
              {chinese ? '今天' : 'Today'}
            </button>
            <button type="button" onClick={() => commit('')}>
              {chinese ? '清空' : 'Clear'}
            </button>
          </div>
        </PopoverSurface>
      ) : null}
    </div>
  )
}
