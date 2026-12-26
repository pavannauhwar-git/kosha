import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import Sheet from './Sheet'
import Button from './Button'
import { M3_SPRING_SNAPPY } from '../../lib/animations'

const MONTH_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  year: 'numeric',
})

const DISPLAY_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function toIsoDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseIsoDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12)
}

function addDays(date, days) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function startOfMonthGrid(viewDate) {
  const first = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1, 12)
  const mondayFirstOffset = (first.getDay() + 6) % 7
  return addDays(first, -mondayFirstOffset)
}

function buildMonthGrid(viewDate) {
  const start = startOfMonthGrid(viewDate)
  return Array.from({ length: 42 }, (_, index) => {
    const date = addDays(start, index)
    return {
      date,
      iso: toIsoDate(date),
      inMonth: date.getMonth() === viewDate.getMonth(),
    }
  })
}

function isSameDay(a, b) {
  return !!a && !!b && toIsoDate(a) === toIsoDate(b)
}

function startOfToday() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
}

function isDayButton(target) {
  return typeof target?.id === 'string' && target.id.startsWith('day-')
}

function isOtherControl(target) {
  return !isDayButton(target)
    && typeof target?.closest === 'function'
    && !!target.closest('button, input, select, textarea, a[href]')
}

export default function PixelDatePicker({
  value,
  onChange,
  disabled = false,
  name,
  placeholder = 'Select date',
  sheetTitle = 'Pick a date',
  clearable = false,
  className = '',
}) {
  const selectedDate = useMemo(() => parseIsoDate(value), [value])
  const [open, setOpen] = useState(false)
  const [viewDate, setViewDate] = useState(() => selectedDate || new Date())
  const [monthDir, setMonthDir] = useState(1)
  const shouldReduceMotion = useReducedMotion()

  const monthGrid = useMemo(() => buildMonthGrid(viewDate), [viewDate])
  const monthKey = `${viewDate.getFullYear()}-${viewDate.getMonth()}`
  // Read on every render so a picker left mounted past midnight moves on.
  const today = startOfToday()

  useEffect(() => {
    if (!open) return

    let focusTimerId = null
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        return
      }
      // Leave the month, Today and Clear buttons their own keys. Enter on a
      // day button clicks it, which selects that day.
      if (isOtherControl(e.target)) return

      let nextDate = null
      switch (e.key) {
        case 'ArrowLeft':
          nextDate = addDays(viewDate, -1)
          break
        case 'ArrowRight':
          nextDate = addDays(viewDate, 1)
          break
        case 'ArrowUp':
          nextDate = addDays(viewDate, -7)
          break
        case 'ArrowDown':
          nextDate = addDays(viewDate, 7)
          break
        case 'PageUp': {
          const y = viewDate.getFullYear()
          const m = viewDate.getMonth() - 1
          const targetYear = m < 0 ? y - 1 : y
          const targetMonth = (m + 12) % 12
          const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate()
          nextDate = new Date(targetYear, targetMonth, Math.min(viewDate.getDate(), lastDay), 12)
          break
        }
        case 'PageDown': {
          const y = viewDate.getFullYear()
          const m = viewDate.getMonth() + 1
          const targetYear = m > 11 ? y + 1 : y
          const targetMonth = m % 12
          const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate()
          nextDate = new Date(targetYear, targetMonth, Math.min(viewDate.getDate(), lastDay), 12)
          break
        }
        case 'Home':
          nextDate = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1, 12)
          break
        case 'End':
          nextDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0, 12)
          break
        case 'Enter':
          if (isDayButton(e.target)) return
          e.preventDefault()
          onChange(toIsoDate(viewDate))
          setOpen(false)
          return
      }

      if (nextDate) {
        e.preventDefault()
        const curIndex = viewDate.getFullYear() * 12 + viewDate.getMonth()
        const nextIndex = nextDate.getFullYear() * 12 + nextDate.getMonth()
        if (nextIndex !== curIndex) {
          setMonthDir(nextIndex > curIndex ? 1 : -1)
        }
        setViewDate(nextDate)
        if (focusTimerId) clearTimeout(focusTimerId)
        focusTimerId = setTimeout(() => {
          focusTimerId = null
          const btn = document.getElementById(`day-${toIsoDate(nextDate)}`)
          if (btn) btn.focus()
        }, 0)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      if (focusTimerId) clearTimeout(focusTimerId)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, viewDate, onChange])

  const displayText = selectedDate ? DISPLAY_FORMATTER.format(selectedDate) : placeholder

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setMonthDir(1)
          setViewDate(selectedDate || new Date())
          setOpen(true)
        }}
        className={[
          'min-w-[122px] shrink-0 text-[15px] bg-transparent outline-none text-right',
          selectedDate ? 'text-ink-3' : 'text-ink-4',
          disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer',
          className,
        ].join(' ')}
      >
        {displayText}
      </button>

      {name ? <input type="hidden" name={name} value={value || ''} /> : null}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle}
      >
        <div className="pb-3">
          <div className="flex items-center justify-between gap-3 mb-3">
            <button
              type="button"
              onClick={() => {
                setMonthDir(-1)
                setViewDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1, 12))
              }}
              className="w-9 h-9 rounded-full border border-kosha-border bg-kosha-surface-2 text-ink-2 flex items-center justify-center transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.95]"
              aria-label="Previous month"
            >
              <CaretLeft size={16} />
            </button>

            <div className="relative flex-1 overflow-x-clip text-center">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.p
                  key={`month-label-${monthKey}`}
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: monthDir * 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: monthDir * -12 }}
                  transition={shouldReduceMotion ? { duration: 0.01 } : M3_SPRING_SNAPPY}
                  className="text-[15px] font-semibold text-ink tracking-tight"
                >
                  {MONTH_FORMATTER.format(viewDate)}
                </motion.p>
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={() => {
                setMonthDir(1)
                setViewDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1, 12))
              }}
              className="w-9 h-9 rounded-full border border-kosha-border bg-kosha-surface-2 text-ink-2 flex items-center justify-center transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.95]"
              aria-label="Next month"
            >
              <CaretRight size={16} />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1.5">
            {WEEKDAY_LABELS.map((label) => (
              <div key={label} className="h-7 flex items-center justify-center text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-4">
                {label.slice(0, 1)}
              </div>
            ))}
          </div>

          <div className="relative overflow-x-clip">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.div
                key={`month-grid-${monthKey}`}
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: monthDir * 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: monthDir * -24 }}
                transition={shouldReduceMotion ? { duration: 0.01 } : M3_SPRING_SNAPPY}
                className="grid grid-cols-7 gap-1.5"
              >
            {monthGrid.map((day) => {
              const isSelected = isSameDay(day.date, selectedDate)
              const isToday = isSameDay(day.date, today)
              const isView = isSameDay(day.date, viewDate)

              return (
                <button
                  key={day.iso}
                  id={`day-${day.iso}`}
                  type="button"
                  tabIndex={isView ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => {
                    onChange(day.iso)
                    setOpen(false)
                  }}
                  className={[
                    'h-9 rounded-full text-[12px] font-semibold transition-[transform,background-color] duration-150 active:scale-[0.94]',
                    isSelected
                      ? 'bg-brand text-brand-on shadow-[0_4px_10px_rgba(var(--ds-primary-rgb),0.26)]'
                      : day.inMonth
                        ? 'text-ink hover:bg-kosha-surface-2'
                        : 'text-ink-4 hover:bg-kosha-surface-2/70',
                    !isSelected && isToday ? 'ring-1 ring-brand/35' : '',
                    !isSelected && isView ? 'ring-2 ring-ink/20' : '',
                  ].join(' ')}
                  aria-label={DISPLAY_FORMATTER.format(day.date)}
                >
                  {day.date.getDate()}
                </button>
              )
            })}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="flex items-center justify-end gap-2 mt-4">
            {clearable && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange('')
                  setOpen(false)
                }}
              >
                Clear
              </Button>
            )}
            <Button
              type="button"
              variant="tonal"
              size="sm"
              onClick={() => {
                onChange(toIsoDate(today))
                setOpen(false)
              }}
            >
              Today
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  )
}
