import { memo, useId } from 'react'
import type { Settings, ThemeMode, WritingMode } from '../types'
import { ModalShell } from './ModalShell'
import { SegmentedControl, ThemeSwatches } from './SettingsControls'
import { CloseIcon } from './icons'

interface Props {
  open: boolean
  settings: Settings
  onUpdateSettings: (patch: Partial<Settings>) => void
  onResetReveals: () => void
  onClose: () => void
}

export const ReaderSettingsSheet = memo(function ReaderSettingsSheet({
  open,
  settings,
  onUpdateSettings,
  onResetReveals,
  onClose,
}: Props) {
  const { fontSize: fs, lineHeight: lh } = settings
  const fontSizeId = useId()
  const lineHeightId = useId()

  const applyFontSize = (next: number) => {
    const clamped = Math.max(15, Math.min(48, Math.round(next)))
    onUpdateSettings({ fontSize: clamped })
  }

  const applyLineHeight = (next: number) => {
    const clamped = Math.max(1.0, Math.min(2.6, Math.round(next * 20) / 20))
    onUpdateSettings({ lineHeight: clamped })
  }

  const formatLineHeight = (value: number) => (Number.isInteger(Math.round(value * 10) / 10) ? value.toFixed(1) : value.toFixed(2))

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      label="排版与纸墨"
      panelClassName="sheet-panel reader-settings-sheet"
      backdropClassName="modal-bottom"
    >
      <div className="sheet-handle" aria-hidden="true" />
      <div className="sheet-header">
        <div>
          <h3>排版与纸墨</h3>
          <p className="sheet-subtitle">调整会即时应用到正文</p>
        </div>
        <button type="button" className="btn-icon" aria-label="关闭排版面板" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
      </div>

      <div className="sheet-body">
        <section className="sheet-section" aria-labelledby={`${fontSizeId}-theme`}>
          <div className="sheet-section-title" id={`${fontSizeId}-theme`}>
            纸色
          </div>
          <ThemeSwatches value={settings.theme} onChange={(theme: ThemeMode) => onUpdateSettings({ theme })} />
        </section>

        <section className="sheet-section" aria-label="文字排版">
          <div className="sheet-label">
            <label htmlFor={fontSizeId}>字号</label>
            <output htmlFor={fontSizeId} className="value-pill">
              {fs} px
            </output>
          </div>
          <div className="slider-row">
            <button type="button" className="stepper-btn" aria-label="减小字号" onClick={() => applyFontSize(fs - 1)}>
              A−
            </button>
            <input
              id={fontSizeId}
              type="range"
              min={15}
              max={48}
              step={1}
              value={fs}
              aria-label="正文字号"
              aria-valuetext={`${fs} 像素`}
              onChange={(event) => applyFontSize(Number(event.target.value))}
            />
            <button type="button" className="stepper-btn" aria-label="增大字号" onClick={() => applyFontSize(fs + 1)}>
              A+
            </button>
          </div>

          <div className="sheet-label range-label">
            <label htmlFor={lineHeightId}>行距</label>
            <output htmlFor={lineHeightId} className="value-pill">
              {formatLineHeight(lh)}
            </output>
          </div>
          <input
            id={lineHeightId}
            type="range"
            min={1.0}
            max={2.6}
            step={0.05}
            value={lh}
            aria-label="正文行距"
            aria-valuetext={`${formatLineHeight(lh)} 倍`}
            onChange={(event) => applyLineHeight(Number(event.target.value))}
          />
        </section>

        <section className="sheet-section" aria-label="对照方式">
          <div className="sheet-section-title">点按段落</div>
          <SegmentedControl
            label="点按段落对照方式"
            value={settings.compareMode}
            options={[
              { value: 'toggle', label: '点按还原' },
              { value: 'compare', label: '旁注释文' },
            ]}
            onChange={(compareMode) => onUpdateSettings({ compareMode })}
          />
        </section>

        <section className="sheet-section" aria-label="版式与沉浸">
          <div className="sheet-section-title">版式</div>
          <SegmentedControl
            label="正文排版方向"
            value={settings.writingMode ?? 'horizontal'}
            options={[
              { value: 'horizontal', label: '现代横排' },
              { value: 'vertical', label: '竖排古卷' },
            ]}
            onChange={(writingMode: WritingMode) => onUpdateSettings({ writingMode })}
          />
          {window.AndroidReader?.setKeepScreenOn && (
            <div className="switch-row">
              <div>
                <div className="switch-title">阅读时屏幕常亮</div>
                <div className="switch-hint">临帖或慢读时防止自动息屏</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="阅读时屏幕常亮"
                aria-checked={Boolean(settings.keepScreenOn)}
                className={settings.keepScreenOn ? 'switch active' : 'switch'}
                onClick={() => onUpdateSettings({ keepScreenOn: !settings.keepScreenOn })}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          )}
          <div className="switch-row">
            <div>
              <div className="switch-title">沉浸工具栏</div>
              <div className="switch-hint">{settings.writingMode === 'vertical' ? '向后滑动时收起，回滑不弹出菜单' : '向下阅读时自动收起顶底栏'}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="沉浸工具栏"
              aria-checked={settings.immersiveMode !== false}
              className={settings.immersiveMode !== false ? 'switch active' : 'switch'}
              onClick={() => onUpdateSettings({ immersiveMode: settings.immersiveMode === false })}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </section>

        <section className="sheet-section sheet-quick-actions" aria-label="阅读操作">
          <button type="button" className="btn-ghost btn-block" onClick={onResetReveals}>
            复原所有段落为草书
          </button>
        </section>
      </div>

      <div className="sheet-footer">
        <button type="button" className="btn-primary btn-block" onClick={onClose}>
          完成
        </button>
      </div>
    </ModalShell>
  )
})
