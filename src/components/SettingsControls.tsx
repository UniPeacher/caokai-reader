import type { ThemeMode } from '../types'

export const THEME_OPTIONS: { value: ThemeMode; label: string; bg: string; ink: string }[] = [
  {
    value: 'auto',
    label: '自动',
    bg: 'linear-gradient(135deg, #f5efe4 0 50%, #1c1815 50% 100%)',
    ink: 'var(--ink)',
  },
  { value: 'light', label: '素宣', bg: '#f5efe4', ink: '#26201a' },
  { value: 'sepia', label: '仿古', bg: '#ebe1cb', ink: '#34291e' },
  { value: 'jade', label: '玉版', bg: '#e5ece4', ink: '#1f2922' },
  { value: 'dark', label: '松烟', bg: '#14110f', ink: '#ddd5c7' },
]

export function ThemeSwatches({
  value,
  onChange,
}: {
  value: ThemeMode
  onChange: (theme: ThemeMode) => void
}) {
  return (
    <div className="theme-swatches" role="group" aria-label="纸色主题">
      {THEME_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'theme-swatch active' : 'theme-swatch'}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          <span
            className="theme-swatch-orb"
            style={{ background: option.bg, color: option.ink }}
            aria-hidden="true"
          />
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

export interface SegmentOption<T extends string> {
  value: T
  label: string
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div className={`segment-control ${className}`.trim()} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'segment-btn active' : 'segment-btn'}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}
