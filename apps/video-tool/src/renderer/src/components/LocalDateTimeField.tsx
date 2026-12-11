import { DateField } from './DateField'

/** Keep wall-clock input unchanged; the consuming filter owns timezone conversion. */
export function updateLocalDateTime(value: string, part: 'date' | 'time', next: string): string {
  const [date = '', time = ''] = value.split('T')
  const nextDate = part === 'date' ? next : date
  const nextTime = part === 'time' ? next : time
  return nextDate || nextTime ? `${nextDate}T${nextTime}` : ''
}

export function LocalDateTimeField({ id, value, onChange, ariaLabel }: {
  id: string
  value: string
  onChange(value: string): void
  ariaLabel: string
}) {
  const [date = '', time = ''] = value.split('T')
  return <div className="local-date-time-field">
    <DateField id={id} value={date} ariaLabel={ariaLabel} onChange={(next) => onChange(updateLocalDateTime(value, 'date', next))} />
    <input type="time" value={time} aria-label={`${ariaLabel} · ${/[\u3400-\u9fff]/u.test(ariaLabel) ? '时间' : 'Time'}`} onChange={(event) => onChange(updateLocalDateTime(value, 'time', event.target.value))} />
  </div>
}
