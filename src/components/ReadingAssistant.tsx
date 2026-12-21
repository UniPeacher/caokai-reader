import { useEffect, useState } from 'react'
import { ModalShell } from './ModalShell'
import { CloseIcon } from './icons'

interface Props {
  open: boolean
  progress: number
  vertical: boolean
  onSeek: (ratio: number) => void
  onLookup: (char: string) => void
  onClose: () => void
}

/** Secondary reading actions stay off the page until requested. */
export function ReadingAssistant({ open, progress, vertical, onSeek, onLookup, onClose }: Props) {
  const [position, setPosition] = useState(Math.round(progress * 100))
  const [character, setCharacter] = useState('')
  // 面板保持挂载以播放退场动画：每次打开时用最新进度重置滑块与输入。
  useEffect(() => {
    if (!open) return
    setPosition(Math.round(progress * 100))
    setCharacter('')
  }, [open, progress])
  const han = Array.from(character.trim()).filter((char) => /\p{Script=Han}/u.test(char))
  const lookupHint = han.length > 1
    ? '请只输入一个汉字。'
    : character.trim() && han.length === 0
      ? '请输入一个汉字。'
      : '也可以直接长按正文中的单字。'
  return (
    <ModalShell open={open} onClose={onClose} label="阅读助手" panelClassName="sheet-panel reading-assistant" backdropClassName="modal-bottom">
      <div className="sheet-handle" aria-hidden="true" />
      <div className="sheet-header">
        <div>
          <h3>阅读助手</h3>
          <p className="sheet-subtitle">定位进度 · 单字对照 · 操作指引</p>
        </div>
        <button type="button" className="btn-icon" aria-label="关闭阅读助手" onClick={onClose}><CloseIcon size={20} /></button>
      </div>
      <div className="sheet-body">
        <section className="sheet-section">
          <div className="sheet-label"><label htmlFor="chapter-position">本章进度</label><output htmlFor="chapter-position" className="value-pill">{position}%</output></div>
          <input
            id="chapter-position"
            type="range"
            className="assistant-slider"
            min="0"
            max="100"
            value={position}
            aria-valuetext={`本章 ${position}%`}
            style={{ ['--fill' as string]: `${position}%` }}
            onChange={(event) => setPosition(Number(event.target.value))}
          />
          <div className="seek-actions">
            <span>只在本章内定位</span>
            <button type="button" className="btn-primary btn-compact" onClick={() => { onSeek(position / 100); onClose() }}>前往此处</button>
          </div>
        </section>
        <section className="sheet-section">
          <label className="sheet-section-title" htmlFor="lookup-character">输入一个字，查看草楷对照</label>
          <form className="character-lookup" onSubmit={(event) => { event.preventDefault(); if (han.length === 1) onLookup(han[0]) }}>
            <input
              id="lookup-character"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={8}
              placeholder="如：春"
              value={character}
              onChange={(event) => setCharacter(event.target.value)}
              aria-describedby="lookup-hint"
            />
            <button type="submit" className="btn-primary" disabled={han.length !== 1}>查看字形</button>
          </form>
          <p id="lookup-hint" className="assistant-note">{lookupHint}</p>
        </section>
        <details className="reading-guide">
          <summary>阅读操作指引</summary>
          <dl>
            <div><dt>对照释文</dt><dd>轻点段落切换草楷；键盘聚焦段落后按 Enter 或空格。</dd></div>
            <div><dt>精研单字</dt><dd>按住正文单字约半秒，查看诸家草体并收藏到生字本。</dd></div>
            <div>
              <dt>{vertical ? '竖排阅读' : '横排阅读'}</dt>
              <dd>{vertical ? '左右滑动浏览，← 向后读、→ 回看；回滑不会弹出菜单。' : '上下滚动浏览正文，向下阅读时工具栏自动收起。'}点击角落的“菜单”可重新展开。</dd>
            </div>
            <div><dt>快捷翻章</dt><dd>Alt + ← 上一章，Alt + → 下一章；Esc 关闭面板；手机返回键逐层关闭面板。</dd></div>
          </dl>
        </details>
      </div>
      <div className="sheet-footer"><button type="button" className="btn-primary btn-block" onClick={onClose}>返回阅读</button></div>
    </ModalShell>
  )
}
