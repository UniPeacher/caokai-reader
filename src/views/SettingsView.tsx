import { clearAllChapterCache } from '../db'
import { useEffect, useId, useRef, useState } from 'react'
import type { CursiveSource, Settings, ThemeMode, WritingMode } from '../types'
import { BUILTIN_FONTS, ensurePreviewFonts, loadCustomFont } from '../fonts'
import { saveCustomFontBlob } from '../db'
import { SegmentedControl, ThemeSwatches } from '../components/SettingsControls'

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatLineHeight(value: number): string {
  return Number.isInteger(Math.round(value * 10) / 10) ? value.toFixed(1) : value.toFixed(2)
}

export function SettingsView({ settings, onChange }: Props) {
  const [uploadStatus, setUploadStatus] = useState<string | null>(null)
  const [uploadTone, setUploadTone] = useState<'info' | 'success' | 'error'>('info')
  const [cacheNotice, setCacheNotice] = useState('')
  const [version] = useState(() => window.AndroidReader?.getAppVersion?.())
  const [storageText, setStorageText] = useState('检测中…')
  const fileRef = useRef<HTMLInputElement | null>(null)
  const fontSizeId = useId()
  const lineHeightId = useId()

  useEffect(() => {
    void ensurePreviewFonts()
    if (navigator.storage?.estimate) {
      void navigator.storage
        .estimate()
        .then(({ usage, quota }) => {
          if (usage === undefined) {
            setStorageText('浏览器未提供空间统计')
            return
          }
          const total = quota ? ` / ${formatBytes(quota)}` : ''
          setStorageText(`已用 ${formatBytes(usage)}${total}`)
        })
        .catch(() => setStorageText('离线缓存已就绪'))
    } else {
      setStorageText('离线缓存已就绪')
    }
  }, [])

  const simplifiedFonts = BUILTIN_FONTS.filter((font) => font.group === 'simplified')
  const traditionalFonts = BUILTIN_FONTS.filter((font) => font.group === 'traditional')

  const handleUploadFont = async (file: File | undefined) => {
    if (!file) return
    setUploadTone('info')
    setUploadStatus('正在校验并加载字库…')
    try {
      await loadCustomFont(file)
      await saveCustomFontBlob(file)
      onChange({ cursiveSource: 'custom', hasCustomFont: true })
      setUploadTone('success')
      setUploadStatus(`已启用自定义字体：${file.name}`)
    } catch (error) {
      setUploadTone('error')
      setUploadStatus(`字体无法解析：${error instanceof Error ? error.message : '请确认文件完整'}`)
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const renderFont = (font: (typeof BUILTIN_FONTS)[number]) => {
    const active = settings.cursiveSource === font.key
    return (
      <button
        key={font.key}
        type="button"
        className={active ? 'font-preview-card active' : 'font-preview-card'}
        aria-pressed={active}
        onClick={() => onChange({ cursiveSource: font.key as CursiveSource })}
      >
        <span
          className="font-preview-sample"
          style={{ fontFamily: `'Preview-${font.family}', 'LXGW WenKai', serif` }}
        >
          永和风骨
        </span>
        <span className="font-preview-name">{font.label}</span>
        {active && <span className="selected-mark" aria-hidden="true">✓</span>}
      </button>
    )
  }

  const customFontActive = settings.cursiveSource === 'custom'
  const hasCustomFont = customFontActive || Boolean(settings.hasCustomFont)

  return (
    <section className="settings-page">
      <header className="page-header">
        <div>
          <div className="brand-line">
            <span className="brand-seal">纸墨</span>
            <span className="brand-note">目之所及 · 皆可调适</span>
          </div>
          <h1 className="page-title">阅读设置</h1>
          <p className="page-subtitle">选一份喜欢的纸色与字帖，让长时间阅读更舒服</p>
        </div>
      </header>

      <div className="settings-layout">
        <section className="settings-card settings-card-wide" aria-labelledby="font-settings-title">
          <div className="settings-card-head">
            <div>
              <h2 id="font-settings-title" className="settings-card-title">草书字帖</h2>
              <p className="settings-hint">按需加载当前页所需字形，不必预先下载整套字库。</p>
            </div>
            <span className="seal-badge">{BUILTIN_FONTS.length} 家</span>
          </div>

          <h3 className="settings-group-title">简繁通用</h3>
          <div className="font-preview-grid">{simplifiedFonts.map(renderFont)}</div>

          <h3 className="settings-group-title">传统繁体</h3>
          <div className="font-preview-grid">{traditionalFonts.map(renderFont)}</div>

          <h3 className="settings-group-title">其他来源</h3>
          <div className="font-preview-grid">
            <button
              type="button"
              className={settings.cursiveSource === 'system' ? 'font-preview-card active' : 'font-preview-card'}
              aria-pressed={settings.cursiveSource === 'system'}
              onClick={() => onChange({ cursiveSource: 'system' })}
            >
              <span className="font-preview-sample" style={{ fontFamily: "'Kaiti SC', 'STKaiti', 'KaiTi', system-ui, serif" }}>永和风骨</span>
              <span className="font-preview-name">跟随系统</span>
              {settings.cursiveSource === 'system' && <span className="selected-mark" aria-hidden="true">✓</span>}
            </button>
            {hasCustomFont && (
              <button
                type="button"
                className={customFontActive ? 'font-preview-card active' : 'font-preview-card'}
                aria-pressed={customFontActive}
                onClick={() => onChange({ cursiveSource: 'custom' })}
              >
                <span className="font-preview-sample" style={{ fontFamily: "'CustomCursive', 'LXGW WenKai', serif" }}>永和风骨</span>
                <span className="font-preview-name">自定义字体</span>
                {customFontActive && <span className="selected-mark" aria-hidden="true">✓</span>}
              </button>
            )}
          </div>

          <button type="button" className="upload-drop" onClick={() => fileRef.current?.click()}>
            <span className="upload-icon" aria-hidden="true">＋</span>
            <strong>{hasCustomFont ? '更换自定义草书字体' : '导入本地自定义字体'}</strong>
            <span className="upload-hint">支持 TTF / OTF / WOFF / WOFF2，仅存本机</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            hidden
            onChange={(event) => void handleUploadFont(event.target.files?.[0])}
          />
          <p className={`upload-status tone-${uploadTone}`} role="status" aria-live="polite">
            {uploadStatus ?? '\u00a0'}
          </p>
        </section>

        <section className="settings-card" aria-labelledby="reading-settings-title">
          <div className="settings-card-head">
            <div>
              <h2 id="reading-settings-title" className="settings-card-title">阅读纸墨与版式</h2>
              <p className="settings-hint">也可以在每个阅读页随时微调。</p>
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-label">纸色主题</div>
            <ThemeSwatches value={settings.theme} onChange={(theme: ThemeMode) => onChange({ theme })} />
          </div>

          <div className="setting-block">
            <div className="setting-label">点按段落对照方式</div>
            <SegmentedControl
              label="点按段落对照方式"
              value={settings.compareMode}
              options={[
                { value: 'toggle', label: '点按还原' },
                { value: 'compare', label: '旁注释文' },
              ]}
              onChange={(compareMode) => onChange({ compareMode })}
            />
          </div>

          <div className="setting-block">
            <div className="setting-label">正文排版方向</div>
            <SegmentedControl
              label="正文排版方向"
              value={settings.writingMode ?? 'horizontal'}
              options={[
                { value: 'horizontal', label: '现代横排' },
                { value: 'vertical', label: '竖排古卷' },
              ]}
              onChange={(writingMode: WritingMode) => onChange({ writingMode })}
            />
          </div>

          {window.AndroidReader?.setKeepScreenOn && (
            <div className="switch-row settings-switch">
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
                onClick={() => onChange({ keepScreenOn: !settings.keepScreenOn })}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          )}
          <div className="switch-row settings-switch">
            <div>
              <div className="switch-title">沉浸式滚动</div>
              <div className="switch-hint">向下阅读时自动收起顶底栏</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="沉浸式滚动"
              aria-checked={settings.immersiveMode !== false}
              className={settings.immersiveMode !== false ? 'switch active' : 'switch'}
              onClick={() => onChange({ immersiveMode: settings.immersiveMode === false })}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="setting-block range-block">
            <div className="sheet-label">
              <label htmlFor={fontSizeId}>正文字号</label>
              <output htmlFor={fontSizeId} className="value-pill">{settings.fontSize} px</output>
            </div>
            <input
              id={fontSizeId}
              type="range"
              min={15}
              max={48}
              step={1}
              value={settings.fontSize}
              aria-label="正文字号"
              aria-valuetext={`${settings.fontSize} 像素`}
              onChange={(event) => onChange({ fontSize: Math.max(15, Math.min(48, Number(event.target.value))) })}
            />
          </div>

          <div className="setting-block range-block">
            <div className="sheet-label">
              <label htmlFor={lineHeightId}>正文行距</label>
              <output htmlFor={lineHeightId} className="value-pill">{formatLineHeight(settings.lineHeight)}</output>
            </div>
            <input
              id={lineHeightId}
              type="range"
              min={1.0}
              max={2.6}
              step={0.05}
              value={settings.lineHeight}
              aria-label="正文行距"
              aria-valuetext={`${formatLineHeight(settings.lineHeight)} 倍`}
              onChange={(event) => onChange({ lineHeight: Math.max(1.0, Math.min(2.6, Math.round(Number(event.target.value) * 20) / 20)) })}
            />
          </div>
        </section>

        <section className="settings-card settings-card-compact" aria-labelledby="about-settings-title">
          <div className="settings-card-head">
            <div>
              <h2 id="about-settings-title" className="settings-card-title">关于与离线存储</h2>
              <p className="settings-hint">100% 本地离线运行 · 无需云端服务</p>
            </div>
          </div>
          <div className="storage-info">
            <span>本机离线空间</span>
            <span>{storageText}</span>
          </div>
          {version && (
            <div className="storage-info" style={{ marginTop: '0.5rem' }}>
              <span>Android 离线版</span>
              <span>v{version}</span>
            </div>
          )}
          <div style={{ marginTop: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                void clearAllChapterCache()
                  .then(() => {
                    setCacheNotice('已清理章节解析缓存（书籍与进度不受影响）')
                    if (navigator.storage?.estimate) {
                      void navigator.storage.estimate().then(({ usage, quota }) => {
                        if (usage !== undefined) {
                          const total = quota ? ` / ${formatBytes(quota)}` : ''
                          setStorageText(`已用 ${formatBytes(usage)}${total}`)
                        }
                      }).catch(() => undefined)
                    }
                  })
                  .catch(() => setCacheNotice('缓存清理失败，请重试'))
              }}
            >
              清理章节解析缓存
            </button>
            {cacheNotice && (
              <span className="settings-hint" role="status" aria-live="polite">
                {cacheNotice}
              </span>
            )}
          </div>
          <p className="privacy-note">书籍、阅读进度与生字记录均保存在本机，完全离线、永不上传。</p>
        </section>
      </div>

    </section>
  )
}
