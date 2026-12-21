import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const BOOKS_DIR = path.join(ROOT_DIR, 'public', 'books')
const COVERS_DIR = path.join(BOOKS_DIR, 'covers')
const MODIFIED_AT = '2026-12-22T00:00:00Z'

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * 在 SVG 中逐字竖排渲染文本，避免不同 WebView/渲染器对 writing-mode 的兼容性差异。
 */
function renderVerticalChars({
  text,
  x,
  startY,
  stepY,
  fontSize,
  fill,
  fontWeight = '400',
  letterOpacity = 1,
}) {
  const chars = Array.from(text)
  return chars
    .map((ch, idx) => {
      const y = startY + idx * stepY
      const opacityAttr = letterOpacity < 1 ? ` opacity="${letterOpacity}"` : ''
      return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="${fontSize}" font-weight="${fontWeight}" fill="${fill}"${opacityAttr}>${escapeXml(ch)}</text>`
    })
    .join('\n    ')
}

function renderBindingStitches(strokeColor) {
  const ys = [46, 148, 250, 352, 434]
  const lines = ys.map(
    (y) =>
      `<line x1="334" y1="${y}" x2="352" y2="${y}" stroke="${strokeColor}" stroke-width="0.9" opacity="0.55"/>`,
  )
  return `
    <!-- 线装书右侧订线与书口 -->
    <line x1="334" y1="16" x2="334" y2="464" stroke="${strokeColor}" stroke-width="1" opacity="0.45"/>
    <circle cx="334" cy="148" r="2.1" fill="${strokeColor}" opacity="0.55"/>
    <circle cx="334" cy="250" r="2.1" fill="${strokeColor}" opacity="0.55"/>
    <circle cx="334" cy="352" r="2.1" fill="${strokeColor}" opacity="0.55"/>
    ${lines.join('\n    ')}
  `
}

function renderSeal({ x, y, chars, bg, fg, style = 'yang' }) {
  const [c1, c2] = Array.from(chars)
  if (style === 'yin') {
    // 白文阴刻印
    return `
    <g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="32" height="32" rx="3" fill="${bg}" opacity="0.92"/>
      <rect x="2.2" y="2.2" width="27.6" height="27.6" rx="1.8" fill="none" stroke="${fg}" stroke-width="0.7" opacity="0.45"/>
      <text x="16" y="10.8" text-anchor="middle" dominant-baseline="central" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="11.5" font-weight="600" fill="${fg}">${escapeXml(c1)}</text>
      <text x="16" y="22" text-anchor="middle" dominant-baseline="central" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="11.5" font-weight="600" fill="${fg}">${escapeXml(c2)}</text>
    </g>`
  }
  // 朱文阳刻印
  return `
    <g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="32" height="32" rx="3" fill="none" stroke="${bg}" stroke-width="2.2" opacity="0.88"/>
      <rect x="3" y="3" width="26" height="26" rx="1.5" fill="none" stroke="${bg}" stroke-width="0.6" opacity="0.42"/>
      <text x="16" y="11" text-anchor="middle" dominant-baseline="central" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="11.5" font-weight="700" fill="${bg}" opacity="0.92">${escapeXml(c1)}</text>
      <text x="16" y="22" text-anchor="middle" dominant-baseline="central" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="11.5" font-weight="700" fill="${bg}" opacity="0.92">${escapeXml(c2)}</text>
    </g>`
}

function buildCoverSvg({
  slug,
  title,
  author,
  subtitle,
  sealText,
  sealStyle,
  palette,
  motifSvg,
}) {
  const titleChars = Array.from(title)
  const titleFontSize = titleChars.length <= 2 ? 48 : titleChars.length <= 5 ? 36 : 31
  const titleStepY = titleChars.length <= 2 ? 64 : titleChars.length <= 5 ? 46 : 39
  const slipHeight = Math.max(168, titleChars.length * titleStepY + 46)
  const slipY = 48
  const titleStartY = slipY + (slipHeight - (titleChars.length - 1) * titleStepY) / 2

  const authorText = author.replace(/[〔〕]/g, '')
  const authorFontSize = 13.5
  const authorStepY = 18.5
  const authorStartY = slipY + 18

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 480" width="360" height="480" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <linearGradient id="bg-${slug}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgTop}"/>
      <stop offset="52%" stop-color="${palette.bgMid}"/>
      <stop offset="100%" stop-color="${palette.bgBottom}"/>
    </linearGradient>
    <radialGradient id="glow-${slug}" cx="28%" cy="22%" r="72%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="slip-${slug}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${palette.slipTop}"/>
      <stop offset="100%" stop-color="${palette.slipBottom}"/>
    </linearGradient>
    <filter id="paper-shadow-${slug}" x="-8%" y="-6%" width="118%" height="114%">
      <feDropShadow dx="1.5" dy="2.5" stdDeviation="3" flood-color="${palette.shadow}" flood-opacity="0.16"/>
    </filter>
  </defs>

  <!-- 宣纸底色与柔和光晕 -->
  <rect x="0" y="0" width="360" height="480" fill="url(#bg-${slug})"/>
  <rect x="0" y="0" width="360" height="480" fill="url(#glow-${slug})"/>

  <!-- 宣纸细微纤维纹理 -->
  <g stroke="${palette.fiber}" stroke-width="0.6" opacity="0.18">
    <line x1="22" y1="74" x2="118" y2="73.2"/>
    <line x1="186" y1="128" x2="312" y2="128.8"/>
    <line x1="40" y1="214" x2="148" y2="213.4"/>
    <line x1="194" y1="308" x2="306" y2="307.2"/>
    <line x1="34" y1="388" x2="160" y2="388.8"/>
    <line x1="120" y1="436" x2="294" y2="435.4"/>
  </g>

  <!-- 气韵纹饰 -->
  ${motifSvg}

  <!-- 古籍双边书栏框 -->
  <rect x="16" y="16" width="328" height="448" fill="none" stroke="${palette.borderOuter}" stroke-width="2.4" opacity="0.72"/>
  <rect x="22" y="22" width="316" height="436" fill="none" stroke="${palette.borderInner}" stroke-width="0.9" opacity="0.58"/>

  <!-- 四角回纹饰角 -->
  <g fill="none" stroke="${palette.borderOuter}" stroke-width="1" opacity="0.45">
    <path d="M22 36 H36 V22"/>
    <path d="M324 22 V36 H338"/>
    <path d="M22 444 H36 V458"/>
    <path d="M324 458 V444 H338"/>
  </g>

  ${renderBindingStitches(palette.borderOuter)}

  <!-- 竖排题签框 -->
  <g filter="url(#paper-shadow-${slug})">
    <rect x="50" y="${slipY}" width="78" height="${slipHeight}" rx="1.5" fill="url(#slip-${slug})" stroke="${palette.slipBorder}" stroke-width="1.4"/>
    <rect x="54.5" y="${slipY + 4.5}" width="69" height="${slipHeight - 9}" fill="none" stroke="${palette.slipBorder}" stroke-width="0.65" opacity="0.6"/>
  </g>

  <!-- 题签竖排书名 -->
  ${renderVerticalChars({
    text: title,
    x: 89,
    startY: titleStartY,
    stepY: titleStepY,
    fontSize: titleFontSize,
    fill: palette.ink,
    fontWeight: '600',
  })}

  <!-- 题签右侧竖排朝代与作者 -->
  ${renderVerticalChars({
    text: authorText,
    x: 150,
    startY: authorStartY,
    stepY: authorStepY,
    fontSize: authorFontSize,
    fill: palette.mutedInk,
    fontWeight: '400',
    letterOpacity: 0.9,
  })}

  <!-- 左下角典籍小字副题 -->
  <line x1="50" y1="422" x2="178" y2="422" stroke="${palette.borderInner}" stroke-width="0.8" opacity="0.48"/>
  <text x="50" y="440" font-family='"Songti SC", "Noto Serif SC", "SimSun", serif' font-size="11.5" letter-spacing="2.2" fill="${palette.mutedInk}" opacity="0.88">${escapeXml(subtitle)}</text>

  <!-- 篆意小印 -->
  ${renderSeal({
    x: 136,
    y: Math.min(358, slipY + slipHeight + 18),
    chars: sealText,
    bg: palette.seal,
    fg: palette.sealText,
    style: sealStyle,
  })}

  <!-- 右下角藏书章 -->
  ${renderSeal({
    x: 274,
    y: 406,
    chars: '草楷',
    bg: palette.seal,
    fg: palette.sealText,
    style: sealStyle === 'yin' ? 'yang' : 'yin',
  })}
</svg>
`
}

// ==================== 书目内容定义 ====================

const SHUPU_BOOK = {
  id: 'pre:shupu',
  slug: 'shupu',
  title: '书谱',
  author: '〔唐〕孙过庭',
  identifier: 'urn:caokai-reader:shupu',
  excerpt: '唐代孙过庭草书理论巨著，论四贤得失、草真之辨、五乖五合与学书三境。',
  cover: {
    subtitle: '唐刻墨迹 · 草书典范',
    sealText: '过庭',
    sealStyle: 'yin',
    palette: {
      bgTop: '#f7f0e3',
      bgMid: '#ecdfc7',
      bgBottom: '#dfd0b2',
      fiber: '#8c7656',
      borderOuter: '#4c3e2e',
      borderInner: '#786248',
      slipTop: '#fcf8ef',
      slipBottom: '#f2e8d4',
      slipBorder: '#5f4d39',
      ink: '#251e16',
      mutedInk: '#5c4d3b',
      seal: '#a3382c',
      sealText: '#f9f2e6',
      shadow: '#3b2e1e',
    },
    motifSvg: `
    <!-- 松烟远山与墨晕 -->
    <path d="M24 398 C96 346, 168 358, 224 326 C272 299, 306 312, 336 292 L336 458 L24 458 Z" fill="#4f463a" opacity="0.065"/>
    <path d="M24 422 C88 386, 152 394, 214 366 C262 344, 300 356, 336 340 L336 458 L24 458 Z" fill="#3a3329" opacity="0.085"/>
    <!-- 飞白草意弧线 -->
    <path d="M228 96 C266 132, 224 198, 268 238 C294 262, 260 318, 218 338" fill="none" stroke="#3c3328" stroke-width="5" stroke-linecap="round" opacity="0.075"/>
    <path d="M244 88 C286 128, 236 198, 282 246 C306 272, 272 328, 234 352" fill="none" stroke="#3c3328" stroke-width="1.6" stroke-linecap="round" opacity="0.09"/>
    <circle cx="272" cy="112" r="24" fill="#a3382c" opacity="0.055"/>`,
  },
  chapters: [
    {
      title: '第一节　四贤与书道大义',
      blocks: [
        {
          type: 'p',
          text: '夫自古之善书者，汉魏有钟、张之绝，晋末称二王之妙。王羲之云：“顷寻诸名书，钟、张信为绝伦，其余不足观。”可谓钟、张云没，而羲、献继之。',
        },
        {
          type: 'p',
          text: '又云：“吾书比之钟、张，钟当抗行，或谓过之。张草犹当雁行。然张精熟，池水尽墨，假令寡人耽之若此，未必谢之。”此乃推张迈钟之意也。考其专擅，虽未果于前规；摭以兼通，故无惭于即事。',
        },
        {
          type: 'p',
          text: '评者云：“彼之四贤，古今特绝；而今不逮古，古质而今妍。”夫质以代兴，妍因俗易。虽书契之作，适以记言；而淳醨一迁，质文三变，驰骛沿革，物理常然。贵能古不乖时，今不同弊，所谓“文质彬彬，然后君子”。何必易雕宫于穴处，反玉辂于椎轮者乎！',
        },
        {
          type: 'p',
          text: '又云：“子敬之不及逸少，犹逸少之不及钟、张。”意者以为评得其纲纪，而未详其始卒也。且元常专工于隶书，伯英尤精于草体，彼之二美，而逸少兼之。拟草则余真，比真则长草，虽专工小劣，而博涉多优；总其终始，匪无乖互。',
        },
        {
          type: 'p',
          text: '谢安素善尺牍，而轻子敬之书。子敬尝作佳书与之，谓必存录，安辄题后答之，甚以为恨。安尝问敬：“卿书何如右军？”答云：“故当胜。”安云：“物论殊不尔。”子敬又答：“时人那得知！”敬虽权以此辞折安所鉴，自称胜父，不亦过乎！且立身扬名，事资尊显，胜母之里，曾参不入，以子敬之豪翰，绍右军之笔札，虽复粗传楷则，实恐未克箕裘。',
        },
      ],
    },
    {
      title: '第二节　书体流变与草书真意',
      blocks: [
        {
          type: 'p',
          text: '假令薄解草书，粗传隶法，则好溺偏固，自阂通规。讵知心手会归，若同源而异派；转用之术，犹共树而分条者乎？',
        },
        {
          type: 'p',
          text: '加以趋变适时，行书为要；题勒方幅，真乃居先。草不兼真，殆于专谨；真不通草，殊非翰札。',
        },
        {
          type: 'p',
          text: '真以点画为形质，使转为情性；草以点画为情性，使转为形质。草乖使转，不能成字；真亏点画，犹可记文。回互虽殊，大体相涉。故亦傍通二篆，俯贯八分，包括篇章，涵泳飞白。若毫厘不察，则胡越殊风者焉。',
        },
        {
          type: 'p',
          text: '至如钟繇隶奇，张芝草圣，此乃专精一体，以致绝伦。伯英不真，而点画狼藉；元常不草，使转纵横。自兹已降，不能兼善者，有所不逮，非专精也。',
        },
        {
          type: 'p',
          text: '虽篆隶草章，工用多变，济成厥美，各有攸宜。篆尚婉而通，隶欲精而密，草贵流而畅，章务检而便。然后凛之以风神，温之以妍润，鼓之以枯劲，和之以闲雅。故可达其情性，形其哀乐，验燥湿之殊节，千古依然；体老壮之异时，百龄俄顷。',
        },
      ],
    },
    {
      title: '第三节　翰墨性情与自然妙有',
      blocks: [
        {
          type: 'p',
          text: '至如《乐毅论》《黄庭经》《东方朔画赞》《太史箴》《兰亭集序》《告誓文》，斯并代俗所传，真行绝致者也。',
        },
        {
          type: 'p',
          text: '写《乐毅》则情多怫郁；书《画赞》则意涉瑰奇；《黄庭经》则怡怿虚无；《太史箴》又纵横争折；暨乎《兰亭》兴集，思逸神超；私门诫誓，情拘志惨。',
        },
        {
          type: 'p',
          text: '所谓涉乐方笑，言哀已叹。观其通变，贵得其所。情动形言，取会风骚之意；阳舒阴惨，本乎天地之心。',
        },
        {
          type: 'p',
          text: '观夫悬针垂露之异，奔雷坠石之奇，鸿飞兽骇之姿，鸾舞蛇惊之态，绝岸颓峰之势，临危据槁之形；或重若崩云，或轻如蝉翼；导之则泉注，顿之则山安；纤纤乎似初月之出天崖，落落乎犹众星之列河汉。',
        },
        {
          type: 'p',
          text: '同自然之妙有，非力运之能成。信可谓智巧兼优，心手双畅，翰不虚动，下必有由。一画之间，变起伏于峰杪；一点之内，殊衄挫于豪芒。',
        },
      ],
    },
    {
      title: '第四节　五乖五合',
      blocks: [
        {
          type: 'p',
          text: '又一时而书，有乖有合，合则流媚，乖则雕疏，略言其由，各有其五。',
        },
        {
          type: 'p',
          text: '神怡务闲，一合也；感惠徇知，二合也；时和气润，三合也；纸墨相发，四合也；偶然欲书，五合也。',
        },
        {
          type: 'p',
          text: '心遽体留，一乖也；意违势屈，二乖也；风燥日炎，三乖也；纸墨不称，四乖也；情怠手阑，五乖也。',
        },
        {
          type: 'p',
          text: '乖合之际，优劣互差。得时不如得器，得器不如得志。若五乖同萃，思遏手蒙；五合交臻，神融笔畅。',
        },
      ],
    },
    {
      title: '第五节　学书三境与执使转用',
      blocks: [
        {
          type: 'p',
          text: '若思通楷则，少不如老；学成规矩，老不如少。思则老而愈妙，学乃少而可勉。勉之不已，抑有三时；时然一变，极其分矣。',
        },
        {
          type: 'p',
          text: '至如初学分布，但求平正；既知平正，务追险绝；既能险绝，复归平正。初谓未及，中则过之，后乃通会。通会之际，人书俱老。仲尼云：“五十知命”、“七十从心”。故以达夷险之情，体权变之道，亦犹谋而后动，动不失宜；时然后言，言必中理矣。',
        },
        {
          type: 'p',
          text: '夫心之所达，不易尽于名言；言之所通，尚难形于纸墨。粗可仿佛其状，纲纪其辞。冀酌希夷，取会佳境。阙而未逮，请俟将来。今撰执、使、转、用之由，以祛未悟。',
        },
        {
          type: 'p',
          text: '执，谓深浅长短之类是也；使，谓纵横牵掣之类是也；转，谓钩环盘纡之类是也；用，谓点画向背之类是也。',
        },
        {
          type: 'p',
          text: '夫运用之方，虽由己出，规模所设，信属目前。差之一豪，失之千里。苟知其术，适可兼通。心不厌精，手不忘熟。若运用尽于精熟，规矩谙于胸襟，自然容与徘徊，意先笔后，潇洒流落，翰逸神飞；亦犹弘羊之心，预乎无际；庖丁之目，不见全牛。',
        },
      ],
    },
    {
      title: '第六节　察精拟似与撰谱结语',
      blocks: [
        {
          type: 'p',
          text: '然消息多方，性情不一，乍刚柔以合体，忽劳逸而分驱。或恬澹雍容，内涵筋骨；或折挫槎櫱，外曜锋芒。',
        },
        {
          type: 'p',
          text: '察之者尚精，拟之者贵似。况拟不能似，察不能精，分布犹疏，形骸未检；跃泉之态，未睹其妍，窥井之谈，已闻其丑。心昏拟效之方，手迷挥运之理，求其妍妙，不亦谬哉！',
        },
        {
          type: 'p',
          text: '自汉魏已来，论书者多矣，妍蚩杂糅，条目纠纷：或重述旧章，了不殊于既往；或苟兴新说，竟无益于将来；徒使繁者弥繁，阙者仍阙。',
        },
        {
          type: 'p',
          text: '今撰为六篇，分成两卷，第其工用，名曰《书谱》，庶使一家后进，奉以规模；四海知音，或存观省。缄秘之旨，余无取焉。',
        },
        {
          type: 'p',
          text: '垂拱三年写记。',
        },
      ],
    },
  ],
}

const GUWEN_BOOK = {
  id: 'pre:guwen-selected',
  slug: 'guwen-selected',
  title: '古文名篇选',
  author: '〔先秦至宋〕诸家',
  identifier: 'urn:caokai-reader:guwen-selected',
  excerpt: '收录兰亭集序、桃花源记、陋室铭、爱莲说、岳阳楼记、醉翁亭记、前赤壁赋、出师表八篇传世名文。',
  cover: {
    subtitle: '八篇传世名文 · 全本典藏',
    sealText: '典藏',
    sealStyle: 'yang',
    palette: {
      bgTop: '#edf2eb',
      bgMid: '#dae5d8',
      bgBottom: '#c6d6c5',
      fiber: '#5a7360',
      borderOuter: '#35493a',
      borderInner: '#566f5c',
      slipTop: '#f8faf5',
      slipBottom: '#ecf1e7',
      slipBorder: '#435b49',
      ink: '#1d2820',
      mutedInk: '#495d4e',
      seal: '#a33c32',
      sealText: '#f7f3eb',
      shadow: '#243528',
    },
    motifSvg: `
    <!-- 竹青远峦 -->
    <path d="M22 406 C92 344, 174 374, 246 318 C286 286, 314 294, 338 278 L338 458 L22 458 Z" fill="#3a5241" opacity="0.065"/>
    <path d="M22 432 C98 392, 184 406, 266 364 C298 348, 322 350, 338 342 L338 458 L22 458 Z" fill="#2c4132" opacity="0.085"/>
    <!-- 写意墨竹 -->
    <g stroke="#2f4535" fill="#2f4535" opacity="0.11" stroke-linecap="round">
      <path d="M286 410 Q278 320 290 220 Q296 154 282 90" fill="none" stroke-width="2.4"/>
      <path d="M284 268 Q254 252 232 260" fill="none" stroke-width="1.2"/>
      <path d="M289 196 Q258 176 238 184" fill="none" stroke-width="1.1"/>
      <path d="M286 138 Q310 120 328 124" fill="none" stroke-width="1"/>
      <path d="M234 259 C216 250 202 254 190 264 C206 266 220 266 234 259 Z"/>
      <path d="M248 256 C234 238 218 232 204 234 C216 244 232 252 248 256 Z"/>
      <path d="M240 183 C222 174 206 178 194 188 C210 190 226 190 240 183 Z"/>
      <path d="M256 178 C242 158 228 150 214 152 C226 164 240 172 256 178 Z"/>
      <path d="M312 126 C322 110 330 100 336 94 C332 108 324 118 312 126 Z"/>
    </g>`,
  },
  chapters: [
    {
      title: '第一章　兰亭集序',
      authorLine: '〔晋〕王羲之',
      blocks: [
        {
          type: 'p',
          text: '永和九年，岁在癸丑，暮春之初，会于会稽山阴之兰亭，修禊事也。群贤毕至，少长咸集。此地有崇山峻岭，茂林修竹，又有清流激湍，映带左右，引以为流觞曲水，列坐其次。虽无丝竹管弦之盛，一觞一咏，亦足以畅叙幽情。',
        },
        {
          type: 'p',
          text: '是日也，天朗气清，惠风和畅。仰观宇宙之大，俯察品类之盛，所以游目骋怀，足以极视听之娱，信可乐也。',
        },
        {
          type: 'p',
          text: '夫人之相与，俯仰一世。或取诸怀抱，悟言一室之内；或因寄所托，放浪形骸之外。虽趣舍万殊，静躁不同，当其欣于所遇，暂得于己，快然自足，不知老之将至；及其所之既倦，情随事迁，感慨系之矣。向之所欣，俯仰之间，已为陈迹，犹不能不以之兴怀，况修短随化，终期于尽！古人云：“死生亦大矣。”岂不痛哉！',
        },
        {
          type: 'p',
          text: '每览昔人兴感之由，若合一契，未尝不临文嗟悼，不能喻之于怀。固知一死生为虚诞，齐彭殇为妄作。后之视今，亦犹今之视昔，悲夫！故列叙时人，录其所述，虽世殊事异，所以兴怀，其致一也。后之览者，亦将有感于斯文。',
        },
      ],
    },
    {
      title: '第二章　桃花源记',
      authorLine: '〔晋〕陶渊明',
      blocks: [
        {
          type: 'p',
          text: '晋太元中，武陵人捕鱼为业。缘溪行，忘路之远近。忽逢桃花林，夹岸数百步，中无杂树，芳草鲜美，落英缤纷。渔人甚异之，复前行，欲穷其林。',
        },
        {
          type: 'p',
          text: '林尽水源，便得一山，山有小口，仿佛若有光。便舍船，从口入。初极狭，才通人。复行数十步，豁然开朗。土地平旷，屋舍俨然，有良田、美池、桑竹之属。阡陌交通，鸡犬相闻。其中往来种作，男女衣着，悉如外人。黄发垂髫，并怡然自乐。',
        },
        {
          type: 'p',
          text: '见渔人，乃大惊，问所从来。具答之。便要还家，设酒杀鸡作食。村中闻有此人，咸来问讯。自云先世避秦时乱，率妻子邑人来此绝境，不复出焉，遂与外人间隔。问今是何世，乃不知有汉，无论魏晋。此人一一为具言所闻，皆叹惋。余人各复延至其家，皆出酒食。停数日，辞去。此中人语云：“不足为外人道也。”',
        },
        {
          type: 'p',
          text: '既出，得其船，便扶向路，处处志之。及郡下，诣太守，说如此。太守即遣人随其往，寻向所志，遂迷，不复得路。',
        },
        {
          type: 'p',
          text: '南阳刘子骥，高尚士也，闻之，欣然规往。未果，寻病终。后遂无问津者。',
        },
      ],
    },
    {
      title: '第三章　陋室铭',
      authorLine: '〔唐〕刘禹锡',
      blocks: [
        {
          type: 'p',
          text: '山不在高，有仙则名。水不在深，有龙则灵。斯是陋室，惟吾德馨。',
        },
        {
          type: 'p',
          text: '苔痕上阶绿，草色入帘青。谈笑有鸿儒，往来无白丁。可以调素琴，阅金经。无丝竹之乱耳，无案牍之劳形。',
        },
        {
          type: 'p',
          text: '南阳诸葛庐，西蜀子云亭。孔子云：何陋之有？',
        },
      ],
    },
    {
      title: '第四章　爱莲说',
      authorLine: '〔宋〕周敦颐',
      blocks: [
        {
          type: 'p',
          text: '水陆草木之花，可爱者甚蕃。晋陶渊明独爱菊。自李唐来，世人甚爱牡丹。予独爱莲之出淤泥而不染，濯清涟而不妖，中通外直，不蔓不枝，香远益清，亭亭净植，可远观而不可亵玩焉。',
        },
        {
          type: 'p',
          text: '予谓菊，花之隐逸者也；牡丹，花之富贵者也；莲，花之君子者也。噫！菊之爱，陶后鲜有闻。莲之爱，同予者何人？牡丹之爱，宜乎众矣。',
        },
      ],
    },
    {
      title: '第五章　岳阳楼记',
      authorLine: '〔宋〕范仲淹',
      blocks: [
        {
          type: 'p',
          text: '庆历四年春，滕子京谪守巴陵郡。越明年，政通人和，百废具兴，乃重修岳阳楼，增其旧制，刻唐贤今人诗赋于其上，属予作文以记之。',
        },
        {
          type: 'p',
          text: '予观夫巴陵胜状，在洞庭一湖。衔远山，吞长江，浩浩汤汤，横无际涯，朝晖夕阴，气象万千，此则岳阳楼之大观也，前人之述备矣。然则北通巫峡，南极潇湘，迁客骚人，多会于此，览物之情，得无异乎？',
        },
        {
          type: 'p',
          text: '若夫淫雨霏霏，连月不开，阴风怒号，浊浪排空，日星隐曜，山岳潜形，商旅不行，樯倾楫摧，薄暮冥冥，虎啸猿啼。登斯楼也，则有去国怀乡，忧谗畏讥，满目萧然，感极而悲者矣。',
        },
        {
          type: 'p',
          text: '至若春和景明，波澜不惊，上下天光，一碧万顷，沙鸥翔集，锦鳞游泳，岸芷汀兰，郁郁青青。而或长烟一空，皓月千里，浮光跃金，静影沉璧，渔歌互答，此乐何极！登斯楼也，则有心旷神怡，宠辱偕忘，把酒临风，其喜洋洋者矣。',
        },
        {
          type: 'p',
          text: '嗟夫！予尝求古仁人之心，或异二者之为，何哉？不以物喜，不以己悲，居庙堂之高则忧其民，处江湖之远则忧其君。是进亦忧，退亦忧。然则何时而乐耶？其必曰“先天下之忧而忧，后天下之乐而乐”乎！噫！微斯人，吾谁与归？',
        },
        {
          type: 'p',
          text: '时六年九月十五日。',
        },
      ],
    },
    {
      title: '第六章　醉翁亭记',
      authorLine: '〔宋〕欧阳修',
      blocks: [
        {
          type: 'p',
          text: '环滁皆山也。其西南诸峰，林壑尤美，望之蔚然而深秀者，琅琊也。山行六七里，渐闻水声潺潺，而泻出于两峰之间者，酿泉也。峰回路转，有亭翼然临于泉上者，醉翁亭也。作亭者谁？山之僧智仙也。名之者谁？太守自谓也。太守与客来饮于此，饮少辄醉，而年又最高，故自号曰醉翁也。醉翁之意不在酒，在乎山水之间也。山水之乐，得之心而寓之酒也。',
        },
        {
          type: 'p',
          text: '若夫日出而林霏开，云归而岩穴暝，晦明变化者，山间之朝暮也。野芳发而幽香，佳木秀而繁阴，风霜高洁，水落而石出者，山间之四时也。朝而往，暮而归，四时之景不同，而乐亦无穷也。',
        },
        {
          type: 'p',
          text: '至于负者歌于途，行者休于树，前者呼，后者应，伛偻提携，往来而不绝者，滁人游也。临溪而渔，溪深而鱼肥，酿泉为酒，泉香而酒洌，山肴野蔌，杂然而前陈者，太守宴也。宴酣之乐，非丝非竹，射者中，弈者胜，觥筹交错，起坐而喧哗者，众宾欢也。苍颜白发，颓然乎其间者，太守醉也。',
        },
        {
          type: 'p',
          text: '已而夕阳在山，人影散乱，太守归而宾客从也。树林阴翳，鸣声上下，游人去而禽鸟乐也。然而禽鸟知山林之乐，而不知人之乐；人知从太守游而乐，而不知太守之乐其乐也。醉能同其乐，醒能述以文者，太守也。太守谓谁？庐陵欧阳修也。',
        },
      ],
    },
    {
      title: '第七章　前赤壁赋',
      authorLine: '〔宋〕苏轼',
      blocks: [
        {
          type: 'p',
          text: '壬戌之秋，七月既望，苏子与客泛舟游于赤壁之下。清风徐来，水波不兴。举酒属客，诵明月之诗，歌窈窕之章。少焉，月出于东山之上，徘徊于斗牛之间。白露横江，水光接天。纵一苇之所如，凌万顷之茫然。浩浩乎如冯虚御风，而不知其所止；飘飘乎如遗世独立，羽化而登仙。',
        },
        {
          type: 'p',
          text: '于是饮酒乐甚，扣舷而歌之。歌曰：“桂棹兮兰桨，击空明兮溯流光。渺渺兮予怀，望美人兮天一方。”客有吹洞箫者，倚歌而和之。其声呜呜然，如怨如慕，如泣如诉，余音袅袅，不绝如缕。舞幽壑之潜蛟，泣孤舟之嫠妇。',
        },
        {
          type: 'p',
          text: '苏子愀然，正襟危坐而问客曰：“何为其然也？”客曰：“‘月明星稀，乌鹊南飞’，此非曹孟德之诗乎？西望夏口，东望武昌，山川相缪，郁乎苍苍，此非孟德之困于周郎者乎？方其破荆州，下江陵，顺流而东也，舳舻千里，旌旗蔽空，酾酒临江，横槊赋诗，固一世之雄也，而今安在哉？况吾与子渔樵于江渚之上，侣鱼虾而友麋鹿，驾一叶之扁舟，举匏樽以相属。寄蜉蝣于天地，渺沧海之一粟。哀吾生之须臾，羡长江之无穷。挟飞仙以遨游，抱明月而长终。知不可乎骤得，托遗响于悲风。”',
        },
        {
          type: 'p',
          text: '苏子曰：“客亦知夫水与月乎？逝者如斯，而未尝往也；盈虚者如彼，而卒莫消长也。盖将自其变者而观之，则天地曾不能以一瞬；自其不变者而观之，则物与我皆无尽也，而又何羡乎！且夫天地之间，物各有主，苟非吾之所有，虽一毫而莫取。惟江上之清风，与山间之明月，耳得之而为声，目遇之而成色，取之无禁，用之不竭，是造物者之无尽藏也，而吾与子之所共适。”',
        },
        {
          type: 'p',
          text: '客喜而笑，洗盏更酌。肴核既尽，杯盘狼籍。相与枕藉乎舟中，不知东方之既白。',
        },
      ],
    },
    {
      title: '第八章　出师表',
      authorLine: '〔三国〕诸葛亮',
      blocks: [
        {
          type: 'p',
          text: '先帝创业未半而中道崩殂，今天下三分，益州疲弊，此诚危急存亡之秋也。然侍卫之臣不懈于内，忠志之士忘身于外者，盖追先帝之殊遇，欲报之于陛下也。诚宜开张圣听，以光先帝遗德，恢弘志士之气，不宜妄自菲薄，引喻失义，以塞忠谏之路也。',
        },
        {
          type: 'p',
          text: '宫中府中，俱为一体，陟罚臧否，不宜异同。若有作奸犯科及为忠善者，宜付有司论其刑赏，以昭陛下平明之理，不宜偏私，使内外异法也。',
        },
        {
          type: 'p',
          text: '侍中、侍郎郭攸之、费祎、董允等，此皆良实，志虑忠纯，是以先帝简拔以遗陛下。愚以为宫中之事，事无大小，悉以咨之，然后施行，必能裨补阙漏，有所广益。',
        },
        {
          type: 'p',
          text: '将军向宠，性行淑均，晓畅军事，试用于昔日，先帝称之曰能，是以众议举宠为督。愚以为营中之事，悉以咨之，必能使行阵和睦，优劣得所。',
        },
        {
          type: 'p',
          text: '亲贤臣，远小人，此先汉所以兴隆也；亲小人，远贤臣，此后汉所以倾颓也。先帝在时，每与臣论此事，未尝不叹息痛恨于桓、灵也。侍中、尚书、长史、参军，此悉贞良死节之臣，愿陛下亲之信之，则汉室之隆，可计日而待也。',
        },
        {
          type: 'p',
          text: '臣本布衣，躬耕于南阳，苟全性命于乱世，不求闻达于诸侯。先帝不以臣卑鄙，猥自枉屈，三顾臣于草庐之中，咨臣以当世之事，由是感激，遂许先帝以驱驰。后值倾覆，受任于败军之际，奉命于危难之间，尔来二十有一年矣。',
        },
        {
          type: 'p',
          text: '先帝知臣谨慎，故临崩寄臣以大事也。受命以来，夙夜忧叹，恐托付不效，以伤先帝之明，故五月渡泸，深入不毛。今南方已定，兵甲已足，当奖率三军，北定中原，庶竭驽钝，攘除奸凶，兴复汉室，还于旧都。此臣所以报先帝而忠陛下之职分也。至于斟酌损益，进尽忠言，则攸之、祎、允之任也。',
        },
        {
          type: 'p',
          text: '愿陛下托臣以讨贼兴复之效，不效，则治臣之罪，以告先帝之灵。若无兴德之言，则责攸之、祎、允等之慢，以彰其咎；陛下亦宜自谋，以咨诹善道，察纳雅言，深追先帝遗诏。臣不胜受恩感激。',
        },
        {
          type: 'p',
          text: '今当远离，临表涕零，不知所言。',
        },
      ],
    },
  ],
}

const TANGSONG_BOOK = {
  id: 'pre:tangsong-ci',
  slug: 'tangsong-ci',
  title: '唐宋诗词精粹',
  author: '〔唐宋〕诸家',
  identifier: 'urn:caokai-reader:tangsong-ci',
  excerpt: '精选盛唐气象、山水田园、边塞豪情、中晚唐清音及北宋南宋代表诗词三十首，字形丰富，宜于日课对照。',
  cover: {
    subtitle: '六章三十首 · 诗心墨韵',
    sealText: '清音',
    sealStyle: 'yin',
    palette: {
      bgTop: '#f6ebe5',
      bgMid: '#ebd6ca',
      bgBottom: '#dfc2b3',
      fiber: '#8d5b49',
      borderOuter: '#5d342b',
      borderInner: '#8a5547',
      slipTop: '#fcf7f3',
      slipBottom: '#f2e5dc',
      slipBorder: '#703d32',
      ink: '#2d1a16',
      mutedInk: '#6a4136',
      seal: '#9d2f27',
      sealText: '#fbf3ec',
      shadow: '#47251d',
    },
    motifSvg: `
    <!-- 淡墨弦月与云波 -->
    <circle cx="268" cy="120" r="34" fill="#c79563" opacity="0.16"/>
    <circle cx="256" cy="112" r="30" fill="#f1dfd4" opacity="0.62"/>
    <path d="M180 186 C214 174, 248 180, 286 168 C306 162, 322 166, 336 162" fill="none" stroke="#8a5547" stroke-width="1.2" opacity="0.16"/>
    <path d="M164 202 C202 192, 238 198, 276 188 C298 182, 316 185, 336 182" fill="none" stroke="#8a5547" stroke-width="0.9" opacity="0.12"/>
    <!-- 江波远影 -->
    <path d="M22 396 C78 368, 134 384, 198 358 C258 334, 300 344, 338 326 L338 458 L22 458 Z" fill="#703d32" opacity="0.06"/>
    <path d="M22 426 C88 408, 148 418, 224 394 C272 378, 308 386, 338 372 L338 458 L22 458 Z" fill="#5a2e25" opacity="0.08"/>`,
  },
  chapters: [
    {
      title: '第一章　盛唐气象',
      poems: [
        {
          title: '静夜思',
          author: '〔唐〕李白',
          stanzas: [
            '床前明月光，疑是地上霜。',
            '举头望明月，低头思故乡。',
          ],
        },
        {
          title: '早发白帝城',
          author: '〔唐〕李白',
          stanzas: [
            '朝辞白帝彩云间，千里江陵一日还。',
            '两岸猿声啼不住，轻舟已过万重山。',
          ],
        },
        {
          title: '望庐山瀑布',
          author: '〔唐〕李白',
          stanzas: [
            '日照香炉生紫烟，遥看瀑布挂前川。',
            '飞流直下三千尺，疑是银河落九天。',
          ],
        },
        {
          title: '将进酒',
          author: '〔唐〕李白',
          stanzas: [
            '君不见黄河之水天上来，奔流到海不复回。',
            '君不见高堂明镜悲白发，朝如青丝暮成雪。',
            '人生得意须尽欢，莫使金樽空对月。',
            '天生我材必有用，千金散尽还复来。',
            '烹羊宰牛且为乐，会须一饮三百杯。',
            '岑夫子，丹丘生，将进酒，杯莫停。',
            '与君歌一曲，请君为我倾耳听。',
            '钟鼓馔玉不足贵，但愿长醉不愿醒。',
            '古来圣贤皆寂寞，惟有饮者留其名。',
            '陈王昔时宴平乐，斗酒十千恣欢谑。',
            '主人何为言少钱，径须沽取对君酌。',
            '五花马，千金裘，呼儿将出换美酒，与尔同销万古愁。',
          ],
        },
        {
          title: '望岳',
          author: '〔唐〕杜甫',
          stanzas: [
            '岱宗夫如何？齐鲁青未了。',
            '造化钟神秀，阴阳割昏晓。',
            '荡胸生曾云，决眦入归鸟。',
            '会当凌绝顶，一览众山小。',
          ],
        },
      ],
    },
    {
      title: '第二章　山水田园',
      poems: [
        {
          title: '山居秋暝',
          author: '〔唐〕王维',
          stanzas: [
            '空山新雨后，天气晚来秋。',
            '明月松间照，清泉石上流。',
            '竹喧归浣女，莲动下渔舟。',
            '随意春芳歇，王孙自可留。',
          ],
        },
        {
          title: '鹿柴',
          author: '〔唐〕王维',
          stanzas: [
            '空山不见人，但闻人语响。',
            '返景入深林，复照青苔上。',
          ],
        },
        {
          title: '鸟鸣涧',
          author: '〔唐〕王维',
          stanzas: [
            '人闲桂花落，夜静春山空。',
            '月出惊山鸟，时鸣春涧中。',
          ],
        },
        {
          title: '春晓',
          author: '〔唐〕孟浩然',
          stanzas: [
            '春眠不觉晓，处处闻啼鸟。',
            '夜来风雨声，花落知多少。',
          ],
        },
        {
          title: '枫桥夜泊',
          author: '〔唐〕张继',
          stanzas: [
            '月落乌啼霜满天，江枫渔火对愁眠。',
            '姑苏城外寒山寺，夜半钟声到客船。',
          ],
        },
      ],
    },
    {
      title: '第三章　边塞豪情',
      poems: [
        {
          title: '登鹳雀楼',
          author: '〔唐〕王之涣',
          stanzas: [
            '白日依山尽，黄河入海流。',
            '欲穷千里目，更上一层楼。',
          ],
        },
        {
          title: '出塞二首·其一',
          author: '〔唐〕王昌龄',
          stanzas: [
            '秦时明月汉时关，万里长征人未还。',
            '但使龙城飞将在，不教胡马度阴山。',
          ],
        },
        {
          title: '凉州词二首·其一',
          author: '〔唐〕王翰',
          stanzas: [
            '葡萄美酒夜光杯，欲饮琵琶马上催。',
            '醉卧沙场君莫笑，古来征战几人回？',
          ],
        },
        {
          title: '白雪歌送武判官归京',
          author: '〔唐〕岑参',
          stanzas: [
            '北风卷地白草折，胡天八月即飞雪。',
            '忽如一夜春风来，千树万树梨花开。',
            '散入珠帘湿罗幕，狐裘不暖锦衾薄。',
            '将军角弓不得控，都护铁衣冷难着。',
            '瀚海阑干百丈冰，愁云惨淡万里凝。',
            '中军置酒饮归客，胡琴琵琶与羌笛。',
            '纷纷暮雪下辕门，风掣红旗冻不翻。',
            '轮台东门送君去，去时雪满天山路。',
            '山回路转不见君，雪上空留马行处。',
          ],
        },
        {
          title: '别董大二首·其一',
          author: '〔唐〕高适',
          stanzas: [
            '千里黄云白日曛，北风吹雁雪纷纷。',
            '莫愁前路无知己，天下谁人不识君。',
          ],
        },
      ],
    },
    {
      title: '第四章　中晚唐清音',
      poems: [
        {
          title: '赋得古原草送别',
          author: '〔唐〕白居易',
          stanzas: [
            '离离原上草，一岁一枯荣。',
            '野火烧不尽，春风吹又生。',
            '远芳侵古道，晴翠接荒城。',
            '又送王孙去，萋萋满别情。',
          ],
        },
        {
          title: '清明',
          author: '〔唐〕杜牧',
          stanzas: [
            '清明时节雨纷纷，路上行人欲断魂。',
            '借问酒家何处有？牧童遥指杏花村。',
          ],
        },
        {
          title: '山行',
          author: '〔唐〕杜牧',
          stanzas: [
            '远上寒山石径斜，白云生处有人家。',
            '停车坐爱枫林晚，霜叶红于二月花。',
          ],
        },
        {
          title: '锦瑟',
          author: '〔唐〕李商隐',
          stanzas: [
            '锦瑟无端五十弦，一弦一柱思华年。',
            '庄生晓梦迷蝴蝶，望帝春心托杜鹃。',
            '沧海月明珠有泪，蓝田日暖玉生烟。',
            '此情可待成追忆？只是当时已惘然。',
          ],
        },
        {
          title: '夜雨寄北',
          author: '〔唐〕李商隐',
          stanzas: [
            '君问归期未有期，巴山夜雨涨秋池。',
            '何当共剪西窗烛，却话巴山夜雨时。',
          ],
        },
      ],
    },
    {
      title: '第五章　北宋词风',
      poems: [
        {
          title: '水调歌头·明月几时有',
          author: '〔宋〕苏轼',
          stanzas: [
            '丙辰中秋，欢饮达旦，大醉，作此篇，兼怀子由。',
            '明月几时有？把酒问青天。不知天上宫阙，今夕是何年。我欲乘风归去，又恐琼楼玉宇，高处不胜寒。起舞弄清影，何似在人间。',
            '转朱阁，低绮户，照无眠。不应有恨，何事长向别时圆？人有悲欢离合，月有阴晴圆缺，此事古难全。但愿人长久，千里共婵娟。',
          ],
        },
        {
          title: '念奴娇·赤壁怀古',
          author: '〔宋〕苏轼',
          stanzas: [
            '大江东去，浪淘尽，千古风流人物。故垒西边，人道是，三国周郎赤壁。乱石穿空，惊涛拍岸，卷起千堆雪。江山如画，一时多少豪杰。',
            '遥想公瑾当年，小乔初嫁了，雄姿英发。羽扇纶巾，谈笑间，樯橹灰飞烟灭。故国神游，多情应笑我，早生华发。人生如梦，一尊还酹江月。',
          ],
        },
        {
          title: '定风波·莫听穿林打叶声',
          author: '〔宋〕苏轼',
          stanzas: [
            '三月七日，沙湖道中遇雨，雨具先去，同行皆狼狈，余独不觉。已而遂晴，故作此词。',
            '莫听穿林打叶声，何妨吟啸且徐行。竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。',
            '料峭春风吹酒醒，微冷，山头斜照却相迎。回首向来萧瑟处，归去，也无风雨也无晴。',
          ],
        },
        {
          title: '雨霖铃·寒蝉凄切',
          author: '〔宋〕柳永',
          stanzas: [
            '寒蝉凄切，对长亭晚，骤雨初歇。都门帐饮无绪，留恋处，兰舟催发。执手相看泪眼，竟无语凝噎。念去去，千里烟波，暮霭沉沉楚天阔。',
            '多情自古伤离别，更那堪，冷落清秋节！今宵酒醒何处？杨柳岸，晓风残月。此去经年，应是良辰好景虚设。便纵有千种风情，更与何人说？',
          ],
        },
        {
          title: '浣溪沙·一曲新词酒一杯',
          author: '〔宋〕晏殊',
          stanzas: [
            '一曲新词酒一杯，去年天气旧亭台。夕阳西下几时回？',
            '无可奈何花落去，似曾相识燕归来。小园香径独徘徊。',
          ],
        },
      ],
    },
    {
      title: '第六章　南宋豪婉',
      poems: [
        {
          title: '青玉案·元夕',
          author: '〔宋〕辛弃疾',
          stanzas: [
            '东风夜放花千树，更吹落、星如雨。宝马雕车香满路。凤箫声动，玉壶光转，一夜鱼龙舞。',
            '蛾儿雪柳黄金缕，笑语盈盈暗香去。众里寻他千百度。蓦然回首，那人却在，灯火阑珊处。',
          ],
        },
        {
          title: '破阵子·为陈同甫赋壮词以寄之',
          author: '〔宋〕辛弃疾',
          stanzas: [
            '醉里挑灯看剑，梦回吹角连营。八百里分麾下炙，五十弦翻塞外声，沙场秋点兵。',
            '马作的卢飞快，弓如霹雳弦惊。了却君王天下事，赢得生前身后名。可怜白发生！',
          ],
        },
        {
          title: '声声慢·寻寻觅觅',
          author: '〔宋〕李清照',
          stanzas: [
            '寻寻觅觅，冷冷清清，凄凄惨惨戚戚。乍暖还寒时候，最难将息。三杯两盏淡酒，怎敌他、晚来风急！雁过也，正伤心，却是旧时相识。',
            '满地黄花堆积，憔悴损，如今有谁堪摘？守着窗儿，独自怎生得黑！梧桐更兼细雨，到黄昏、点点滴滴。这次第，怎一个愁字了得！',
          ],
        },
        {
          title: '如梦令·常记溪亭日暮',
          author: '〔宋〕李清照',
          stanzas: [
            '常记溪亭日暮，沉醉不知归路。兴尽晚回舟，误入藕花深处。争渡，争渡，惊起一滩鸥鹭。',
          ],
        },
        {
          title: '满江红·写怀',
          author: '〔宋〕岳飞',
          stanzas: [
            '怒发冲冠，凭栏处、潇潇雨歇。抬望眼、仰天长啸，壮怀激烈。三十功名尘与土，八千里路云和月。莫等闲、白了少年头，空悲切。',
            '靖康耻，犹未雪。臣子恨，何时灭！驾长车，踏破贺兰山缺。壮志饥餐胡虏肉，笑谈渴饮匈奴血。待从头、收拾旧山河，朝天阙。',
          ],
        },
      ],
    },
  ],
}

const BOOKS = [SHUPU_BOOK, GUWEN_BOOK, TANGSONG_BOOK]

// ==================== EPUB 3.0 构建器 ====================

const BASE_CSS = `body {
  font-family: "Songti SC", "Noto Serif SC", "SimSun", serif;
  line-height: 1.9;
  margin: 1.5em;
  color: #241f1a;
}
h1 {
  font-size: 1.45em;
  margin: 0 0 0.8em;
  font-weight: 600;
}
h2 {
  font-size: 1.15em;
  margin: 1.4em 0 0.45em;
  font-weight: 600;
}
p {
  margin: 0.65em 0;
  text-indent: 2em;
}
.meta {
  text-indent: 0;
  color: #6b5e50;
  font-size: 0.92em;
  margin-bottom: 1em;
}
.verse {
  text-indent: 0;
}
`

function buildChapterXhtml(chapter) {
  const parts = [`<h1>${escapeXml(chapter.title)}</h1>`]
  if (chapter.authorLine) {
    parts.push(`<p class="meta">${escapeXml(chapter.authorLine)}</p>`)
  }
  if (Array.isArray(chapter.blocks)) {
    for (const block of chapter.blocks) {
      if (block.type === 'h2') {
        parts.push(`<h2>${escapeXml(block.text)}</h2>`)
      } else {
        parts.push(`<p>${escapeXml(block.text)}</p>`)
      }
    }
  }
  if (Array.isArray(chapter.poems)) {
    for (const [idx, poem] of chapter.poems.entries()) {
      const id = `p${String(idx + 1).padStart(2, '0')}`
      parts.push(`<h2 id="${id}">${escapeXml(poem.title)}</h2>`)
      parts.push(`<p class="meta">${escapeXml(poem.author)}</p>`)
      for (const stanza of poem.stanzas) {
        parts.push(`<p class="verse">${escapeXml(stanza)}</p>`)
      }
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN" lang="zh-CN">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(chapter.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${parts.map((line) => `  ${line}`).join('\n')}
</body>
</html>
`
}

function buildNavXhtml(book, chapterFiles) {
  const items = book.chapters.map((chapter, idx) => {
    const file = chapterFiles[idx]
    if (Array.isArray(chapter.poems) && chapter.poems.length > 0) {
      const subItems = chapter.poems
        .map((poem, pIdx) => {
          const anchor = `p${String(pIdx + 1).padStart(2, '0')}`
          return `          <li><a href="${file}#${anchor}">${escapeXml(poem.title)}</a></li>`
        })
        .join('\n')
      return `      <li>
        <a href="${file}">${escapeXml(chapter.title)}</a>
        <ol>
${subItems}
        </ol>
      </li>`
    }
    return `      <li><a href="${file}">${escapeXml(chapter.title)}</a></li>`
  })

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(book.title)} · 目录</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${items.join('\n')}
    </ol>
  </nav>
</body>
</html>
`
}

function buildContentOpf(book, chapterFiles) {
  const manifestItems = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="css" href="style.css" media-type="text/css"/>',
    '    <item id="cover-image" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>',
    ...chapterFiles.map((file, idx) => {
      const id = `ch${String(idx + 1).padStart(2, '0')}`
      return `    <item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`
    }),
  ]

  const spineItems = chapterFiles.map((_, idx) => {
    const id = `ch${String(idx + 1).padStart(2, '0')}`
    return `    <itemref idref="${id}"/>`
  })

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${escapeXml(book.identifier)}</dc:identifier>
    <dc:title>${escapeXml(book.title)}</dc:title>
    <dc:creator>${escapeXml(book.author)}</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:description>${escapeXml(book.excerpt)}</dc:description>
    <dc:rights>公版古籍（Public Domain）</dc:rights>
    <meta property="dcterms:modified">${MODIFIED_AT}</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
${manifestItems.join('\n')}
  </manifest>
  <spine>
${spineItems.join('\n')}
  </spine>
</package>
`
}

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`

async function buildBook(book) {
  const coverSvg = buildCoverSvg({
    slug: book.slug,
    title: book.title,
    author: book.author,
    ...book.cover,
  })

  const chapterFiles = book.chapters.map((_, idx) => `ch${String(idx + 1).padStart(2, '0')}.xhtml`)

  const zip = new JSZip()
  // EPUB 规范：mimetype 必须为第一个条目且不压缩
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file('META-INF/container.xml', CONTAINER_XML, { compression: 'DEFLATE' })
  zip.file('OEBPS/content.opf', buildContentOpf(book, chapterFiles), { compression: 'DEFLATE' })
  zip.file('OEBPS/nav.xhtml', buildNavXhtml(book, chapterFiles), { compression: 'DEFLATE' })
  zip.file('OEBPS/style.css', BASE_CSS, { compression: 'DEFLATE' })
  zip.file('OEBPS/cover.svg', coverSvg, { compression: 'DEFLATE' })

  for (let i = 0; i < book.chapters.length; i++) {
    zip.file(`OEBPS/${chapterFiles[i]}`, buildChapterXhtml(book.chapters[i]), {
      compression: 'DEFLATE',
    })
  }

  const epubBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  })

  const epubPath = path.join(BOOKS_DIR, `${book.slug}.epub`)
  const coverPath = path.join(COVERS_DIR, `${book.slug}.svg`)

  await writeFile(epubPath, epubBuffer)
  await writeFile(coverPath, coverSvg, 'utf8')

  return {
    id: book.id,
    slug: book.slug,
    file: `books/${book.slug}.epub`,
    title: book.title,
    author: book.author,
    spineCount: book.chapters.length,
    byteSize: epubBuffer.byteLength,
    cover: `books/covers/${book.slug}.svg`,
    excerpt: book.excerpt,
  }
}

async function main() {
  await mkdir(COVERS_DIR, { recursive: true })
  const catalog = []
  for (const book of BOOKS) {
    const entry = await buildBook(book)
    catalog.push(entry)
    console.log(
      `已生成 ${entry.file}（${entry.spineCount} 章，${entry.byteSize} 字节）与 ${entry.cover}`,
    )
  }

  const catalogPath = path.join(BOOKS_DIR, 'catalog.json')
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
  console.log(`已生成 books/catalog.json（共 ${catalog.length} 本）`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
