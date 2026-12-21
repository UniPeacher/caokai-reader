import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

let toastRoot: HTMLDivElement | null = null

function getToastRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  if (toastRoot && toastRoot.isConnected) return toastRoot
  const existing = document.getElementById('cr-toast-root')
  if (existing) {
    toastRoot = existing as HTMLDivElement
    return toastRoot
  }
  toastRoot = document.createElement('div')
  toastRoot.id = 'cr-toast-root'
  toastRoot.setAttribute('role', 'region')
  toastRoot.setAttribute('aria-label', '通知')
  document.body.appendChild(toastRoot)
  return toastRoot
}

interface ToastProps {
  message: string | null | undefined
  actionLabel?: string
  onAction?: () => void
  /** 额外类名，如 toast-success / toast-error */
  tone?: 'info' | 'success' | 'error'
  busy?: boolean
}

/**
 * 全局 Toast：通过 Portal 挂到 body 下的独立容器，
 * 避免被 .app-shell 的层叠上下文困住而被弹窗 / 抽屉 / 底部面板遮挡。
 */
export function Toast({ message, actionLabel, onAction, tone = 'info', busy = false }: ToastProps): ReactNode {
  if (!message) return null
  const root = getToastRoot()
  if (!root) return null
  const className = [
    'toast-banner',
    actionLabel ? 'toast-with-action' : '',
    tone !== 'info' ? `toast-${tone}` : '',
    busy ? 'toast-busy' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return createPortal(
    <div className={className} role="status" aria-live="polite">
      {busy && <span className="toast-spinner" aria-hidden="true" />}
      <span className="toast-message">{message}</span>
      {actionLabel && onAction && (
        <button type="button" className="toast-action" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>,
    root,
  )
}
