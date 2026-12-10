/**
 * 右栏：选中色卡的色值、和谐色、对比度、色盲模拟与导出。
 *
 * 三栏还是抽屉由 CSS 媒体查询决定（main.css 的 max-width: 1080px 分支），JS 不读断点。
 * opened 只表达「用户有没有点过卡片」：宽窗下它不产生任何视觉作用，详情始终是常驻第三栏；
 * 窄窗下未点开时由 CSS 把抽屉移出可视区（visibility:hidden 同时移出焦点序列与可达性树）。
 * 这样窗口在两档之间来回拉伸时，状态与布局始终一致。
 * 抽屉的遮罩是 App 里的独立元素 .cc-scrim，不在这里：抽屉带位移，放里面盖不住左侧网格。
 */
import { useMemo, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Button, Segmented, Select } from '../ui/index.jsx'
import {
  COLOR_BLIND_TYPES, contrastRatio, describePalette, harmony, readableTextColor, simulateColorBlindness
} from '../js/color.js'
import { cardMeta, cardTitle } from '../js/title.js'

const HARMONY_MODES = [
  { value: 'complementary', label: '互补' },
  { value: 'triadic', label: '三角' },
  { value: 'analogous', label: '类似' },
  { value: 'scale', label: '明度阶' }
]

export function DetailPanel({
  card, favorites, onCopy, onToggleFavorite, onExport, blindType, onBlindTypeChange, onClose, opened
}) {
  const [harmonyMode, setHarmonyMode] = useState('complementary')
  // 对比度的两个选择连同所属卡片一起记：换了卡片就回到默认，不会留着一张卡里没有的颜色。
  const [contrastPick, setContrastPick] = useState({ cardId: '', base: '', text: '' })

  const favorite = card ? favorites.has(card.id) : false
  const harmonyResult = useMemo(() => (card?.colors.length ? harmony(card.colors[0]) : null), [card])
  const harmonyColors = useMemo(() => {
    if (!harmonyResult) return null
    return harmonyResult[harmonyMode] ?? harmonyResult.complementary
  }, [harmonyResult, harmonyMode])

  const paletteNote = useMemo(() => (card ? describePalette(card.colors) : null), [card])

  /** 两个下拉共用一份选项：卡内颜色在前，黑白垫底（卡里已有纯白或纯黑时不重复加）。 */
  const contrastOptions = useMemo(() => {
    const list = (card?.colors ?? []).map(color => ({ value: color, label: color.toUpperCase() }))
    const present = new Set(list.map(option => option.value.toLowerCase()))
    for (const color of ['#ffffff', '#000000']) {
      if (!present.has(color)) list.push({ value: color, label: color.toUpperCase() })
    }
    return list
  }, [card])

  /*
   * 默认背景取首色，文字取黑白里对比度更高的那个：打开一张卡最常问的是「这个色配深字还是浅字」。
   * 卡内两色叠加是次要用法，留给用户在下拉里自己选。
   * 选过的值连同所属卡片一起记，换卡片即失效；值不在当前选项里时也回到默认。
   */
  const defaultBackground = card?.colors[0] ?? '#ffffff'
  const defaultText = useMemo(() => readableTextColor(defaultBackground), [defaultBackground])
  const picked = contrastPick.cardId === card?.id ? contrastPick : { base: '', text: '' }
  const optionValues = useMemo(() => new Set(contrastOptions.map(option => option.value)), [contrastOptions])
  const background = optionValues.has(picked.base) ? picked.base : defaultBackground
  const contrastText = optionValues.has(picked.text) ? picked.text : defaultText

  const contrast = useMemo(() => {
    if (!card?.colors.length) return null
    const ratio = contrastRatio(contrastText, background)
    return ratio ? { ...ratio, background } : null
  }, [card, contrastText, background])

  /** 每个颜色在该色盲视角下的近似所见；模拟后若出现重复，说明这些色块对此视角不可区分。 */
  const simulated = useMemo(() => {
    if (!card?.colors.length) return { colors: [], collapses: false }
    const list = card.colors.map(color => simulateColorBlindness(color, blindType) ?? color)
    return { colors: list, collapses: new Set(list).size < list.length }
  }, [card, blindType])

  const panelClass = `cc-detail${opened ? ' is-open' : ''}`

  if (!card) {
    return (
      <aside className={panelClass} aria-label="色卡详情">
        <div className="cc-detail-empty">
          <p className="cc-detail-empty-title">选一张配色卡</p>
          <p className="cc-detail-empty-body">点左侧任意卡片，这里显示色值、和谐色与对比度检查。</p>
        </div>
      </aside>
    )
  }

  return (
    <aside className={panelClass} aria-label="色卡详情">
      <header className="cc-detail-head">
        <div className="cc-detail-titles">
          <h2 className="cc-detail-name" title={cardTitle(card)}>{cardTitle(card)}</h2>
          <p className="cc-detail-meta">
            {cardMeta(card, paletteNote).map((part, index) => <span key={`${index}-${part}`}>{part}</span>)}
          </p>
        </div>
        <div className="cc-detail-actions">
          <button
            type="button"
            className={`cc-icon-btn${favorite ? ' is-on' : ''}`}
            aria-label={favorite ? '取消收藏' : '加入收藏'}
            aria-pressed={favorite}
            title={favorite ? '取消收藏' : '加入收藏'}
            onClick={() => onToggleFavorite(card)}
          >{favorite ? '♥' : '♡'}</button>
          <button type="button" className="cc-icon-btn cc-detail-close" aria-label="收起详情" title="收起详情" onClick={onClose}>×</button>
        </div>
      </header>

      <div className="cc-detail-scroll">
        <section className="cc-section" aria-label="色值">
          {/* 单色卡只有一个色值，铺满整行，否则右半边空着。 */}
          <ul className={`cc-swatches${card.colors.length === 1 ? ' is-single' : ''}`}>
            {card.colors.map((color, index) => (
              <li key={`${color}-${index}`}>
                <button
                  type="button"
                  className="cc-swatch"
                  onClick={() => onCopy(color)}
                  title={`复制 ${color.toUpperCase()}`}
                >
                  <span className="cc-swatch-chip" style={{ background: color }} aria-hidden="true" />
                  <span className="cc-swatch-value">{color.toUpperCase()}</span>
                  {/* 悬停提示从「复制」两个字换成共享复制图标：整行本身就是一个复制按钮，
                      文字在 36px 行里会把色值挤窄，图标不占额外宽度。 */}
                  <span className="cc-swatch-copy" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('copy', 14) }} />
                </button>
              </li>
            ))}
          </ul>
          {card.kind === 'gradient' && card.gradient && (
            <button
              type="button"
              className="cc-gradient-row"
              onClick={() => onCopy(card.gradient.replace(/^background:\s*/, ''))}
              title="复制渐变声明"
            >
              <span className="cc-gradient-preview" style={{ backgroundImage: `linear-gradient(to right, ${card.colors.join(', ')})` }} aria-hidden="true" />
              <span className="cc-gradient-code">{card.gradient.replace(/^background:\s*/, '')}</span>
            </button>
          )}
        </section>

        <section className="cc-section" aria-label="和谐色">
          <div className="cc-section-head">
            <h3 className="cc-section-title">和谐色</h3>
            <Segmented
              ariaLabel="和谐色类型"
              value={harmonyMode}
              options={HARMONY_MODES}
              onChange={setHarmonyMode}
            />
          </div>
          <div className="cc-harmony">
            {(harmonyColors ?? []).map((color, index) => (
              <button
                key={`${color}-${index}`}
                type="button"
                className="cc-harmony-chip"
                style={{ background: color, color: readableTextColor(color) }}
                onClick={() => onCopy(color)}
                title={`复制 ${color.toUpperCase()}`}
              >{color.toUpperCase()}</button>
            ))}
          </div>
          {/* 白、黑、灰没有色相，基准色被换成了暖色：不说明的话，用户会奇怪原色为什么不在结果里。 */}
          {harmonyResult?.achromatic && (
            <p className="cc-note cc-note-inline">{card.colors[0].toUpperCase()} 是无彩色，没有色相可搭配，这里以暖色 {harmonyResult.base.toUpperCase()} 为基准生成。</p>
          )}
        </section>

        <section className="cc-section" aria-label="对比度检查">
          <div className="cc-section-head">
            <h3 className="cc-section-title">对比度</h3>
            {contrast && (
              <span className={`cc-contrast-ratio${contrast.aaNormal ? ' is-pass' : ' is-fail'}`}>
                {contrast.ratio}:1
              </span>
            )}
          </div>
          <div className="cc-contrast-sample" style={{ background, color: contrastText }}>
            正文示例 Aa 123
          </div>
          {/* 两个下拉都列出卡内颜色加黑白：多色卡真正要查的是「卡里任意两色能不能叠在一起用」。 */}
          <div className="cc-contrast-controls">
            <label className="cc-field">
              <span className="cc-field-label">背景</span>
              <Select
                ariaLabel="对比度背景色"
                value={background}
                options={contrastOptions}
                onChange={value => setContrastPick({ cardId: card.id, base: value, text: contrastText })}
              />
            </label>
            <label className="cc-field">
              <span className="cc-field-label">文字</span>
              <Select
                ariaLabel="对比度文字色"
                value={contrastText}
                options={contrastOptions}
                onChange={value => setContrastPick({ cardId: card.id, base: background, text: value })}
              />
            </label>
          </div>
          {contrast && (
            <ul className="cc-contrast-list" aria-label="对比度判定">
              <li className={contrast.aaNormal ? 'ok' : 'bad'}><b>{contrast.aaNormal ? '通过' : '不通过'}</b><span>AA 正文</span></li>
              <li className={contrast.aaLarge ? 'ok' : 'bad'}><b>{contrast.aaLarge ? '通过' : '不通过'}</b><span>AA 大字</span></li>
              <li className={contrast.aaaNormal ? 'ok' : 'bad'}><b>{contrast.aaaNormal ? '通过' : '不通过'}</b><span>AAA 正文</span></li>
            </ul>
          )}
        </section>

        {/* 色盲模拟回答的是「这组颜色之间还能不能区分」，单色卡没有可比对象，不显示。 */}
        {card.colors.length > 1 && (
          <section className="cc-section" aria-label="色盲模拟">
            <div className="cc-section-head">
              <h3 className="cc-section-title">色盲模拟</h3>
              <Segmented ariaLabel="色盲类型" value={blindType} options={COLOR_BLIND_TYPES} onChange={onBlindTypeChange} />
            </div>
            {/* 原色与模拟后上下对照：单看模拟结果无从判断偏了多少，两行并排才看得出来。 */}
            <div className="cc-blind" aria-label="原色">
              {card.colors.map((color, index) => (
                <span key={`${color}-${index}`} className="cc-blind-chip" style={{ background: color }} title={`原色 ${color.toUpperCase()}`} />
              ))}
            </div>
            <div className="cc-blind" aria-label="模拟后">
              {simulated.colors.map((color, index) => (
                <span key={`${color}-${index}`} className="cc-blind-chip" style={{ background: color }} title={`模拟后 ${color.toUpperCase()}`} />
              ))}
            </div>
            <p className="cc-note">
              {simulated.collapses ? '下排出现重合，这些色块在该视角下难以区分。' : '上排原色，下排为该视角所见。'}
            </p>
          </section>
        )}

        <section className="cc-section" aria-label="导出">
          <h3 className="cc-section-title">导出</h3>
          <div className="cc-export">
            <Button size="sm" onClick={() => onExport('css')}>CSS 变量</Button>
            <Button size="sm" onClick={() => onExport('json')}>JSON</Button>
            <Button size="sm" onClick={() => onExport('markdown')}>Markdown</Button>
            <Button size="sm" onClick={() => onExport('png')}>色条 PNG</Button>
          </div>
        </section>
      </div>
    </aside>
  )
}
