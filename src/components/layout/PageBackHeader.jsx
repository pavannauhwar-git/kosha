import { useEffect } from 'react'
import { ArrowLeft } from '@phosphor-icons/react'
import { trackTopBar } from '../../lib/themeColor'

export default function PageBackHeader({
  title,
  onBack,
  rightSlot = null,
  className = '',
}) {
  useEffect(() => trackTopBar(), [])

  return (
    <div className={`app-topbar ${className}`.trim()}>
      <div className="app-topbar-safe-fill" aria-hidden="true" />
      <div className="app-topbar-inner">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          className="w-9 h-9 rounded-full bg-kosha-surface border border-kosha-border flex items-center justify-center transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.2,0,0,1)] active:scale-95 active:bg-kosha-surface-2"
        >
          <ArrowLeft size={16} className="text-ink-2" />
        </button>

        <h1 className="text-[17px] font-bold leading-tight text-ink tracking-tight flex-1 truncate">{title}</h1>

        {rightSlot ? (
          <div className="shrink-0">{rightSlot}</div>
        ) : (
          <div className="w-9 h-9 shrink-0" aria-hidden />
        )}
      </div>
    </div>
  )
}