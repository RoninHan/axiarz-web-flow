const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { callLLMWithRecovery, extractJSON } = require('../ai/llm');

const coreCache = new Map();
let hostFontLoaderConfigured = false;

const CJK_FONT_CANDIDATES = {
  darwin: [
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  ],
  win32: [
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\simhei.ttf',
    'C:\\Windows\\Fonts\\simsun.ttc',
  ],
  linux: [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
  ],
};

function arrayBufferFromFile(file) {
  const bytes = fs.readFileSync(file);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function configureHostFonts(core) {
  if (hostFontLoaderConfigured || !core.fontManager) return;
  const candidates = CJK_FONT_CANDIDATES[process.platform] || CJK_FONT_CANDIDATES.linux;
  const cjkFont = candidates.find((candidate) => fs.existsSync(candidate));
  core.fontManager.setFallbackUserAgent(process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows' : 'Linux');
  if (cjkFont) {
    const data = arrayBufferFromFile(cjkFont);
    // Headless 生成必须可离线复现；统一交给系统 CJK 字体承载拉丁与中文，避免 Google Fonts 网络抖动卡住门禁。
    core.fontManager.setHostFontLoader(async () => data);
  }
  hostFontLoaderConfigured = true;
}

function runtimeRoot(runtime) {
  if (runtime && runtime.root) return runtime.root;
  if (!runtime || !runtime.cli) throw new Error('OpenPencil Agent 缺少运行时路径');
  return path.resolve(path.dirname(runtime.cli), '..', '..', '..', '..');
}

async function loadOpenPencilCore(runtime) {
  const root = runtimeRoot(runtime);
  const entry = path.join(root, 'node_modules', '@open-pencil', 'core', 'dist', 'index.js');
  if (!fs.existsSync(entry)) throw new Error(`OpenPencil Core 不存在：${entry}`);
  if (!coreCache.has(entry)) coreCache.set(entry, import(pathToFileURL(entry).href));
  return coreCache.get(entry);
}

function escapeXML(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function screenSize(screen, blueprint) {
  const mobile = screen.surface === 'mobile' || ['mobile-web', 'native-mobile'].includes(blueprint.platform);
  if (mobile) return { width: 390, height: 844 };
  if (screen.type === 'marketing' || screen.layoutMode === 'long-page') return { width: 1440, height: Math.max(1800, 860 + (screen.sections || []).length * 360) };
  if (screen.layoutMode === 'immersive' || ['workspace', 'editor', 'canvas', 'map'].includes(screen.type)) return { width: 1440, height: 960 };
  return { width: 1440, height: 960 };
}

function createSkeletonJSX(blueprint) {
  const width = Math.max(...blueprint.screens.map((screen) => screenSize(screen, blueprint).width), 390) + 160;
  const slots = blueprint.screens.map((screen) => {
    const size = screenSize(screen, blueprint);
    return `<Frame name="Slot · ${escapeXML(screen.id)}" w={${size.width}} h={${size.height}} flex="col" justify="center" items="center" bg="${blueprint.theme.background}" stroke="#CBD5E1" strokeWidth={1} rounded={24}><Text size={18} weight="medium" color="#64748B">正在设计 ${escapeXML(screen.name)}</Text></Frame>`;
  }).join('');
  return `<Frame name="${escapeXML(blueprint.productName)} · Design Gallery" w={${width}} flex="col" gap={80} p={80} bg="${blueprint.theme.background}">${slots}</Frame>`;
}

function unwrapJSX(value) {
  let source = String(value || '').trim();
  if (source.startsWith('{')) {
    const parsed = extractJSON(source);
    source = String(parsed.jsx || '');
  }
  return source.replace(/^```(?:jsx|tsx|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

function validateDesignJSX(value) {
  const jsx = unwrapJSX(value);
  if (!/^<Frame\b/.test(jsx) || !/<\/Frame>\s*$/.test(jsx)) throw new Error('页面 JSX 必须只有一个 Frame 根节点');
  if (/<(?:script|style|iframe|object|embed|foreignObject)\b/i.test(jsx)) throw new Error('页面 JSX 包含不支持的可执行或嵌入元素');
  if (/\bon[A-Z][A-Za-z]*\s*=|javascript:|data:text\/html/i.test(jsx)) throw new Error('页面 JSX 包含事件处理器或可执行 URL');
  if (jsx.length > 90000) throw new Error('页面 JSX 超过 90000 字符，请拆分结构');
  return jsx;
}

function numericJSXProp(attributes, name) {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*\\{(-?\\d+(?:\\.\\d+)?)\\}`));
  return match ? Number(match[1]) : null;
}

function hexColorFromTag(tag, prop) {
  const match = String(tag || '').match(new RegExp(`\\b${prop}\\s*=\\s*["'](#[0-9a-f]{6})["']`, 'i'));
  return match ? match[1].toUpperCase() : null;
}

function relativeLuminance(hex) {
  const channels = [1, 3, 5]
    .map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function normalizeDecorativeGeometry(jsx) {
  return String(jsx || '')
    .replace(/<(Frame|View)\b([^>]*)>/g, (tag, element, attributes) => `<${element}${attributes.replace(/\s+(?:right|bottom|mt|mr|mb|ml|mx|my)\s*=\s*(?:\{[^}]*\}|["'][^"']*["'])/g, '')}>`)
    .replace(/<Line\b([^>]*)\/>/g, (tag, attributes) => {
      const x1 = numericJSXProp(attributes, 'x1');
      const y1 = numericJSXProp(attributes, 'y1');
      const x2 = numericJSXProp(attributes, 'x2');
      const y2 = numericJSXProp(attributes, 'y2');
      let next = attributes.replace(/\s+(?:x1|y1|x2|y2|orientation)\s*=\s*(?:\{[^}]*\}|["'][^"']*["'])/g, '');
      if ([x1, y1, x2, y2].every(Number.isFinite) && !/\b(?:w|width|h|height)\s*=/.test(next)) {
        const width = Math.max(1, Math.abs(x2 - x1));
        const height = Math.max(1, Math.abs(y2 - y1));
        next += ` x={${Math.min(x1, x2)}} y={${Math.min(y1, y2)}} w={${width}} h={${height}}`;
      }
      return `<Line${next} />`;
    })
    .replace(/<Ellipse\b([^>]*)\/>/g, (tag, attributes) => {
      const cx = numericJSXProp(attributes, 'cx');
      const cy = numericJSXProp(attributes, 'cy');
      const rx = numericJSXProp(attributes, 'rx');
      const ry = numericJSXProp(attributes, 'ry');
      let next = attributes.replace(/\s+(?:cx|cy|rx|ry)\s*=\s*(?:\{[^}]*\}|["'][^"']*["'])/g, '');
      if ([cx, cy, rx, ry].every(Number.isFinite) && !/\b(?:w|width|h|height)\s*=/.test(next)) next += ` x={${cx - rx}} y={${cy - ry}} w={${rx * 2}} h={${ry * 2}}`;
      return `<Ellipse${next} />`;
    });
}

function normalizeLayoutJSX(jsx) {
  const source = normalizeDecorativeGeometry(jsx);
  const stack = [];
  const frames = [];
  const textNodes = [];
  const tagPattern = /<\/?(Frame|View|Text)\b[^>]*>/g;
  let match;
  while ((match = tagPattern.exec(source))) {
    const tag = match[0];
    if (/^<\//.test(tag)) {
      const node = stack.pop();
      if (node) {
        node.closeStart = match.index;
        (node.type === 'text' ? textNodes : frames).push(node);
      }
      continue;
    }
    const parent = stack.at(-1) || null;
    const node = { type: match[1].toLowerCase() === 'text' ? 'text' : 'frame', start: match.index, end: match.index + tag.length, tag, parent, children: [], hasDirectGrowChild: false, needsWidth: false };
    if (parent) {
      parent.children.push(node);
      if (node.type === 'frame' && /\bgrow\s*=/.test(tag)) parent.hasDirectGrowChild = true;
    }
    if (/\/>$/.test(tag)) (node.type === 'text' ? textNodes : frames).push(node);
    else stack.push(node);
  }
  for (const node of stack) (node.type === 'text' ? textNodes : frames).push(node);
  const hasWidth = (frame) => /\b(?:w|width)\s*=/.test(frame.tag);
  const fillsWidth = (frame) => /\b(?:w|width)\s*=\s*["']fill["']/.test(frame.tag) || frame.needsWidth;
  for (const frame of frames) {
    const isGrid = /\bgrid(?:\s|=|\/?>)/.test(frame.tag);
    const rowNeedsWidth = /\bflex\s*=\s*["']row["']/.test(frame.tag) && frame.hasDirectGrowChild;
    frame.needsWidth = !hasWidth(frame) && (isGrid || rowNeedsWidth);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const frame of frames) {
      if (hasWidth(frame) || frame.needsWidth) continue;
      const parentConstrained = frame.parent && (hasWidth(frame.parent) || frame.parent.needsWidth);
      const isColumn = /\bflex\s*=\s*["']col["']/.test(frame.tag);
      const parentIsColumn = /\bflex\s*=\s*["']col["']/.test(frame.parent?.tag || '');
      const isBetweenRow = /\bflex\s*=\s*["']row["']/.test(frame.tag) && /\bjustify\s*=\s*["']between["']/.test(frame.tag);
      if (parentConstrained && ((isColumn && (parentIsColumn || frame.children.some(fillsWidth))) || isBetweenRow)) {
        frame.needsWidth = true;
        changed = true;
      }
    }
  }
  const insertions = [];
  const removals = [];
  for (const frame of frames) {
    if (frame.needsWidth) insertions.push(frame.end - (frame.tag.endsWith('/>') ? 2 : 1));
    if (/\bgrid(?:\s|=|\/?>)/.test(frame.parent?.tag || '')) {
      const widthMatch = frame.tag.match(/\s+(?:w|width)\s*=\s*["']fill["']/);
      if (widthMatch) removals.push([frame.start + widthMatch.index, frame.start + widthMatch.index + widthMatch[0].length, '']);
    }
  }
  for (const node of textNodes) {
    const parent = node.parent;
    const parentConstrained = parent?.type === 'frame' && (hasWidth(parent) || parent.needsWidth);
    const parentIsColumn = /\bflex\s*=\s*["']col["']/.test(parent?.tag || '');
    const alreadyConstrained = /\b(?:w|width|maxW)\s*=/.test(node.tag);
    const content = node.closeStart ? source.slice(node.end, node.closeStart).replace(/<[^>]+>/g, '').trim() : '';
    if (parentConstrained && parentIsColumn && !alreadyConstrained && Array.from(content).length >= 32) insertions.push(node.end - 1);

    const foreground = hexColorFromTag(node.tag, 'color');
    let ancestor = parent;
    let background = null;
    while (ancestor && !background) {
      background = hexColorFromTag(ancestor.tag, 'bg');
      ancestor = ancestor.parent;
    }
    if (foreground && background && contrastRatio(foreground, background) < 4.5) {
      const candidates = ['#0F172A', '#FFFFFF'];
      const replacement = candidates.sort((a, b) => contrastRatio(b, background) - contrastRatio(a, background))[0];
      const colorMatch = node.tag.match(/\bcolor\s*=\s*["']#[0-9a-f]{6}["']/i);
      if (colorMatch) {
        const start = node.start + colorMatch.index;
        removals.push([start, start + colorMatch[0].length, `color="${replacement}"`]);
      }
    }
  }
  const linePattern = /<Line\b[^>]*\/?>/g;
  while ((match = linePattern.exec(source))) {
    const tag = match[0];
    if (/\b(?:w|width)\s*=/.test(tag) && !/\b(?:h|height)\s*=/.test(tag)) {
      const closeOffset = tag.endsWith('/>') ? 2 : 1;
      const insertionIndex = match.index + tag.length - closeOffset;
      const value = /\s/.test(tag[tag.length - closeOffset - 1] || '') ? 'h={1} ' : ' h={1}';
      insertions.push([insertionIndex, value]);
    }
  }
  let normalized = source;
  const edits = [...insertions.map((entry) => Array.isArray(entry) ? [entry[0], entry[0], entry[1]] : [entry, entry, ' w="fill"']), ...removals];
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) normalized = `${normalized.slice(0, start)}${value}${normalized.slice(end)}`;
  return normalized;
}

function designContext(blueprint, screen) {
  return {
    productName: blueprint.productName,
    productType: blueprint.productType,
    platform: blueprint.platform,
    designDirection: blueprint.designDirection,
    theme: blueprint.theme,
    screen,
  };
}

function analyzeGeneratedCopy(values) {
  const texts = values.map((value) => String(value || '').trim()).filter(Boolean);
  const findings = [];
  const lorem = texts.filter((value) => /lorem ipsum/i.test(value));
  if (lorem.length) findings.push({ severity: 'blocker', message: `页面包含 Lorem Ipsum：${lorem.slice(0, 2).join('、')}` });
  const controls = texts.filter((value) => /^(输入框|按钮|卡片|示例内容|占位文案|placeholder)$/i.test(value));
  if (controls.length) findings.push({ severity: 'major', message: `页面把控件或占位词当成最终文案：${[...new Set(controls)].join('、')}` });
  const genericContacts = texts.filter((value) => /(?:@|https?:\/\/)(?:www\.)?(?:company|example)\.(?:com|cn)\b/i.test(value));
  if (genericContacts.length) findings.push({ severity: 'warning', message: `规格未提供真实联系方式，页面仍使用通用联系占位：${genericContacts.slice(0, 2).join('、')}` });
  return findings;
}

function inspectRenderedScreen(figma, blueprint, screen, nodeId) {
  const root = figma.currentPage.findOne((node) => node.id === nodeId);
  const findings = [];
  if (!root) return { pass: false, findings: [{ severity: 'blocker', message: '页面根节点不存在' }] };
  const expected = screenSize(screen, blueprint);
  if (root.type !== 'FRAME') findings.push({ severity: 'blocker', message: '页面根节点必须是 Frame' });
  if (root.name !== `Screen · ${screen.id} · ${screen.name}`) findings.push({ severity: 'major', message: `根节点名称必须是 Screen · ${screen.id} · ${screen.name}` });
  if (Math.abs(Number(root.width || 0) - expected.width) > 4) findings.push({ severity: 'blocker', message: `画板宽度应为 ${expected.width}，实际为 ${Math.round(root.width || 0)}` });
  if (Number(root.height || 0) < Math.min(760, expected.height * 0.8)) findings.push({ severity: 'blocker', message: `画板高度不足，实际为 ${Math.round(root.height || 0)}` });
  const descendants = typeof root.findAll === 'function' ? root.findAll(() => true) : [];
  const texts = descendants.filter((node) => node.type === 'TEXT');
  const textValues = texts.map((node) => String(node.characters || ''));
  const characters = textValues.join('');
  if (texts.length < 4 || Array.from(characters).length < 24) findings.push({ severity: 'blocker', message: '有效文字内容过少，页面仍像线框或占位画布' });
  const collapsedTexts = texts.filter((node) => Number(node.width || 0) < 2 || Number(node.height || 0) < 2);
  if (collapsedTexts.length) findings.push({ severity: 'blocker', message: `${collapsedTexts.length} 个文本节点尺寸为零或接近零` });
  findings.push(...analyzeGeneratedCopy(textValues));
  return { pass: !findings.some((item) => ['blocker', 'major'].includes(item.severity)), findings, metrics: { textNodes: texts.length, characters: Array.from(characters).length, width: root.width, height: root.height } };
}

const IGNORED_DECORATIVE_PROPS = new Set(['x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'rx', 'ry', 'orientation']);

function classifyRenderWarnings(warnings) {
  const ignored = [];
  const blocking = [];
  for (const warning of warnings || []) {
    const message = String(warning || '');
    const match = message.match(/^Unsupported prop \"([^\"]+)\" on <(line|ellipse)> is ignored\.?$/i);
    if (match && IGNORED_DECORATIVE_PROPS.has(match[1].toLowerCase())) ignored.push(message);
    else blocking.push(message);
  }
  return { ignored, blocking };
}

function classifyOverlapFindings(figma, rootId, overlap) {
  const root = rootId ? figma.currentPage.findOne((node) => node.id === rootId) : null;
  const nodeIds = root ? new Set([root.id, ...root.findAll(() => true).map((node) => node.id)]) : null;
  const relevant = (overlap?.overlaps || []).filter((item) => !nodeIds || nodeIds.has(item.nodeA?.id) || nodeIds.has(item.nodeB?.id));
  const ignored = [];
  const blocking = [];
  for (const item of relevant) {
    const internalDecorativeGeometry = item.category === 'sibling-overlap'
      && ((item.nodeA?.type === 'VECTOR' && item.nodeB?.type === 'VECTOR') || (item.nodeA?.type === 'LINE' && item.nodeB?.type === 'LINE'))
      && item.nodeA?.parentId && item.nodeA.parentId === item.nodeB?.parentId;
    const thinLine = [item.nodeA, item.nodeB].find((node) => node?.type === 'LINE' && Math.min(Number(node.width || 0), Number(node.height || 0)) <= 2 && Number(node.opacity ?? 1) <= 0.5);
    const decorativeLineCrossing = item.category === 'sibling-overlap' && !!thinLine;
    const geometricallyContained = item.category === 'parent-overflow' && item.nodeA?.parentId === item.nodeB?.id
      && Number(item.nodeA.x || 0) >= -1 && Number(item.nodeA.y || 0) >= -1
      && Number(item.nodeA.x || 0) + Number(item.nodeA.width || 0) <= Number(item.nodeB.width || 0) + 1
      && Number(item.nodeA.y || 0) + Number(item.nodeA.height || 0) <= Number(item.nodeB.height || 0) + 1;
    const ratio = Number(item.ratio || 0);
    const materialOverflow = item.category !== 'parent-overflow'
      || (item.nodeA?.type === 'TEXT' ? ratio >= 0.1 : ratio >= 0.2);
    if (internalDecorativeGeometry || decorativeLineCrossing || geometricallyContained || !materialOverflow) ignored.push(item);
    else blocking.push(item);
  }
  return { relevant, ignored, blocking, summary: overlap?.summary || null };
}

async function inspectScreenOverlaps(overlapTool, figma, rootId) {
  if (!overlapTool) return { relevant: [], ignored: [], blocking: [], summary: null };
  const overlap = await overlapTool.execute(figma, { severity: 'major', include_absolute: false, limit: 500 });
  return classifyOverlapFindings(figma, rootId, overlap);
}

function visualReviewSummary(records, enabled) {
  if (!enabled) return { status: 'disabled', passed: false };
  const reviews = records.map((record) => record.verification || record.review).filter(Boolean);
  if (reviews.some((review) => review.skipped)) return { status: 'skipped', passed: false, reason: reviews.find((review) => review.skipped)?.reason };
  const passed = reviews.length === records.length && reviews.every((review) => review.decision === 'pass' && Number(review.score || 0) >= 82);
  return { status: passed ? 'passed' : 'incomplete', passed, minimumScore: reviews.length ? Math.min(...reviews.map((review) => Number(review.score || 0))) : null };
}

async function persistDraft(core, graph, rootId, designDir, report) {
  try {
    const figBytes = await core.exportFigFile(graph);
    fs.writeFileSync(path.join(designDir, 'source.fig'), figBytes);
    const page = graph.getPages()[0];
    const previewBytes = await core.headlessRenderNodes(graph, page.id, [rootId], { scale: 0.5 });
    fs.writeFileSync(path.join(designDir, 'preview.png'), previewBytes);
  } catch (error) {
    report.persistenceError = error.message;
  }
  fs.writeFileSync(path.join(designDir, 'agent-report.json'), JSON.stringify(report, null, 2));
}

function screenSystem(jsxReference, skillText) {
  return `你是拥有完整画布控制能力的资深产品设计师。使用 OpenPencil JSX 设计一个可交付的真实产品页面，而不是控件清单、线框图或通用三卡片模板。

先理解用户、任务、内容和品牌气质，再选择一个明确且有记忆点的视觉方向。排版、色彩、构图、信息密度和装饰语言必须共同服务这个方向。克制设计依靠精确的字体、比例和留白；强烈设计依靠有秩序的对比和构图，而不是堆叠效果。

要求：
- 输出严格 JSON：{"jsx":"单一 Frame 根节点的 OpenPencil JSX","rationale":"一句话说明构图选择"}。
- 只使用参考中支持的 JSX 元素与属性；不输出 HTML、CSS、JavaScript、Markdown 或解释文字。
- 使用输入中的真实业务文案、字段、状态和数据，不虚构通用企业指标、管理员、工单或 company.com。
- 页面根节点名称必须是“Screen · 页面 ID · 页面名”。桌面宽度 1440，移动宽度 390；长页面可以 h="hug"，应用页面使用固定高度。
- 优先使用 Auto Layout/Grid；长文字允许换行并给出合理宽度，不用裁切掩盖问题。
- Grid 容器必须设置 w="fill" 或明确数值宽度；Grid 的直接子项不设置 w="fill"，由轨道控制宽度。包含 grow 子项或 justify="between" 的横向 Frame 也必须设置明确宽度，禁止依赖无约束的 hug 宽度。
- 绝对定位只支持 top 与 left，不使用 right、bottom 或 relative；使用 gap 与 padding，不使用 mt/mr/mb/ml 等 margin 缩写；Line 使用 x、y、w、h，不使用 x1/y1/x2/y2。
- 连续区块不得重复同一种卡片构图。卡片只用于真正的同类并列对象。
- 使用 Icon 元素时统一采用 lucide:*；除品牌图形外不要用文字圆点假装图标。
- 页面必须具备可开发的语义命名、主操作、导航与必要状态线索。

${jsxReference}

${skillText}`;
}

const VISUAL_REVIEW_SYSTEM = `你是严格的产品视觉总监。根据截图和页面设计上下文进行视觉验收，只输出 JSON：
{"score":0,"decision":"pass|revise","strengths":["优点"],"issues":[{"severity":"blocker|major|minor","category":"hierarchy|composition|typography|color|spacing|content|brand|consistency","message":"截图中可观察到的问题","suggestion":"可执行修正"}],"revisionBrief":"供设计模型直接执行的简短修改要求"}。
重点识别：模板感、连续三卡片、无视觉焦点、文字溢出、密度失衡、区块节奏单一、品牌记忆点缺失、低对比和不真实内容。不要因为页面能渲染就给高分；82 分以上才 pass。`;

function selectVisualReviewSections(root, limit = 3) {
  const candidates = Array.from(root?.children || [])
    .filter((node) => node && node.id && node.visible !== false && Number(node.width || 0) >= 320 && Number(node.height || 0) >= 220)
    .sort((a, b) => Number(a.y || 0) - Number(b.y || 0));
  if (candidates.length <= limit) return candidates;
  const indexes = [0, Math.floor((candidates.length - 1) / 2), candidates.length - 1];
  return [...new Set(indexes)].slice(0, limit).map((index) => candidates[index]);
}

async function buildVisualReviewBundle(core, figma, graph, pageId, rootId, fullPng) {
  const images = [`data:image/png;base64,${Buffer.from(fullPng).toString('base64')}`];
  const root = figma.currentPage.findOne((node) => node.id === rootId);
  const sectionNames = [];
  for (const section of selectVisualReviewSections(root)) {
    try {
      const png = await core.headlessRenderNodes(graph, pageId, [section.id], { scale: 1 });
      images.push(`data:image/png;base64,${Buffer.from(png).toString('base64')}`);
      sectionNames.push(section.name || section.id);
    } catch {
      // 分区截图是长页面精读增强；失败时仍使用整页截图完成视觉评审。
    }
  }
  return { images, sectionNames };
}

async function requestScreenJSX(blueprint, screen, settings, context, options, extra = {}) {
  const invoke = options.callLLM || callLLMWithRecovery;
  const system = screenSystem(options.jsxReference, options.skillText || '');
  const user = `设计上下文：\n${JSON.stringify(designContext(blueprint, screen), null, 2)}${extra.feedback ? `\n\n上一版需要修正：\n${JSON.stringify(extra.feedback, null, 2)}\n\n上一版 JSX：\n${extra.previousJSX}` : ''}`;
  const output = await invoke({ system, user }, settings, {
    ...context,
    operation: extra.feedback ? `OpenPencil 页面润色 · ${screen.name}` : `OpenPencil 页面构建 · ${screen.name}`,
    responseFormat: 'json', maxTokens: 12000, timeoutMs: 120000, maxAttempts: 3,
    images: extra.image ? [extra.image] : undefined,
  });
  return normalizeLayoutJSX(validateDesignJSX(output));
}

async function renderWithRepair(core, figma, blueprint, screen, slotId, settings, context, options) {
  let jsx = await requestScreenJSX(blueprint, screen, settings, context, options);
  let target = slotId;
  let result;
  const attempts = [];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      result = await options.renderTool.execute(figma, { replace_id: target, jsx });
    } catch (renderError) {
      attempts.push({ attempt, renderError: renderError.message });
      if (attempt === 2) {
        const error = new Error(`页面“${screen.name}”OpenPencil JSX 解析失败：${renderError.message}`);
        error.code = 'OPENPENCIL_JSX_PARSE_FAILED';
        error.attempts = attempts;
        throw error;
      }
      jsx = await requestScreenJSX(blueprint, screen, settings, context, options, { feedback: { renderError: renderError.message }, previousJSX: jsx });
      continue;
    }
    const warnings = Array.isArray(result && result.warnings) ? result.warnings : [];
    const warningGroups = classifyRenderWarnings(warnings);
    const quality = inspectRenderedScreen(figma, blueprint, screen, result.id);
    const blockingFindings = quality.findings.filter((item) => ['blocker', 'major'].includes(item.severity));
    const layout = await inspectScreenOverlaps(options.overlapTool, figma, result.id);
    attempts.push({ attempt, warnings, ignoredWarnings: warningGroups.ignored, blockingWarnings: warningGroups.blocking, quality, layout: { blocking: layout.blocking, ignoredCount: layout.ignored.length, summary: layout.summary } });
    if (!warningGroups.blocking.length && !blockingFindings.length && !layout.blocking.length) break;
    const messages = [...warningGroups.blocking, ...blockingFindings.map((item) => item.message), ...layout.blocking.slice(0, 12).map((item) => item.message)];
    if (attempt === 2) {
      const error = new Error(`页面“${screen.name}”未通过 OpenPencil 结构门禁：${messages.join('；')}`);
      error.code = 'OPENPENCIL_MECHANICAL_GATE_FAILED';
      error.attempts = attempts;
      throw error;
    }
    target = result.id;
    jsx = await requestScreenJSX(blueprint, screen, settings, context, options, { feedback: { warnings: warningGroups.blocking, mechanicalFindings: blockingFindings, overlapFindings: layout.blocking.slice(0, 12).map((item) => ({ category: item.category, message: item.message, suggestion: item.suggestion, nodeA: item.nodeA, nodeB: item.nodeB })) }, previousJSX: jsx });
  }
  return { id: result.id, jsx, attempts };
}

async function reviewAndPolish(core, figma, graph, blueprint, screen, rendered, settings, context, options, previewDir) {
  const page = graph.getPages()[0];
  const png = await core.headlessRenderNodes(graph, page.id, [rendered.id], { scale: 1 });
  const previewFile = path.join(previewDir, `${screen.id}.png`);
  fs.writeFileSync(previewFile, png);
  if (options.visualReview === false) return { ...rendered, previewFile, review: { skipped: true, reason: 'disabled' } };
  const reviewBundle = await buildVisualReviewBundle(core, figma, graph, page.id, rendered.id, png);
  const invoke = options.callLLM || callLLMWithRecovery;
  let review;
  try {
    const output = await invoke({ system: VISUAL_REVIEW_SYSTEM, user: `页面设计上下文：\n${JSON.stringify(designContext(blueprint, screen), null, 2)}\n\n截图顺序：第一张是整页；后续是用于检查小字号、间距和局部对齐的分区截图：${reviewBundle.sectionNames.join('、') || '无'}。` }, settings, {
      ...context, operation: `OpenPencil 视觉评审 · ${screen.name}`, responseFormat: 'json', maxTokens: 3000, timeoutMs: 90000, images: reviewBundle.images,
    });
    review = extractJSON(output);
  } catch (error) {
    if (error && error.code === 'LLM_VISION_UNSUPPORTED') return { ...rendered, previewFile, review: { skipped: true, reason: error.code, message: error.message } };
    throw error;
  }
  if (review.decision !== 'revise' && Number(review.score || 0) >= 82) return { ...rendered, previewFile, review };
  const revisedJSX = await requestScreenJSX(blueprint, screen, settings, context, options, { feedback: review, previousJSX: rendered.jsx });
  const revised = await options.renderTool.execute(figma, { replace_id: rendered.id, jsx: revisedJSX });
  const warnings = Array.isArray(revised && revised.warnings) ? revised.warnings : [];
  if (warnings.length) throw new Error(`页面“${screen.name}”视觉修订包含不支持属性：${warnings.join('；')}`);
  const revisedQuality = inspectRenderedScreen(figma, blueprint, screen, revised.id);
  if (!revisedQuality.pass) throw new Error(`页面“${screen.name}”视觉修订破坏了结构门禁：${revisedQuality.findings.map((item) => item.message).join('；')}`);
  const revisedPng = await core.headlessRenderNodes(graph, page.id, [revised.id], { scale: 1 });
  fs.writeFileSync(previewFile, revisedPng);
  const verificationBundle = await buildVisualReviewBundle(core, figma, graph, page.id, revised.id, revisedPng);
  const verificationOutput = await invoke({ system: VISUAL_REVIEW_SYSTEM, user: `复验已修订页面。页面设计上下文：\n${JSON.stringify(designContext(blueprint, screen), null, 2)}\n\n截图顺序：第一张是整页；后续分区：${verificationBundle.sectionNames.join('、') || '无'}。` }, settings, {
    ...context, operation: `OpenPencil 视觉复验 · ${screen.name}`, responseFormat: 'json', maxTokens: 3000, timeoutMs: 90000, images: verificationBundle.images,
  });
  const verification = extractJSON(verificationOutput);
  if (verification.decision !== 'pass' || Number(verification.score || 0) < 82) {
    const error = new Error(`页面“${screen.name}”视觉复验未达到 82 分（${Number(verification.score || 0)} 分）`);
    error.code = 'OPENPENCIL_VISUAL_GATE_FAILED';
    error.review = verification;
    throw error;
  }
  return { id: revised.id, jsx: revisedJSX, attempts: rendered.attempts, previewFile, review, verification, polished: true };
}

async function generateWithDesignAgent({ runtime, blueprint, settings, context = {}, skillText = '', designDir, visualReview = true, callLLM: invoke }) {
  const core = await loadOpenPencilCore(runtime);
  configureHostFonts(core);
  const graph = new core.SceneGraph();
  const figma = new core.FigmaAPI(graph);
  const renderTool = core.ALL_TOOLS.find((tool) => tool.name === 'render');
  const overlapTool = core.ALL_TOOLS.find((tool) => tool.name === 'analyze_overlaps');
  const getJSXTool = core.ALL_TOOLS.find((tool) => tool.name === 'get_jsx');
  if (!renderTool || !overlapTool || !getJSXTool) throw new Error('OpenPencil Core 缺少 Design Agent 所需工具');

  fs.mkdirSync(designDir, { recursive: true });
  const previewDir = path.join(designDir, 'previews');
  const jsxDir = path.join(designDir, 'jsx');
  fs.mkdirSync(previewDir, { recursive: true });
  fs.mkdirSync(jsxDir, { recursive: true });

  const skeleton = await renderTool.execute(figma, { jsx: createSkeletonJSX(blueprint) });
  if (skeleton.warnings && skeleton.warnings.length) throw new Error(`OpenPencil 骨架无效：${skeleton.warnings.join('；')}`);
  const slots = new Map(figma.currentPage.findAll((node) => node.name && node.name.startsWith('Slot · ')).map((node) => [node.name.slice('Slot · '.length), node.id]));
  const records = [];
  const options = { callLLM: invoke, skillText, jsxReference: core.JSX_REFERENCE, renderTool, overlapTool, visualReview };

  for (const screen of blueprint.screens) {
    const slotId = slots.get(screen.id);
    if (!slotId) throw new Error(`OpenPencil 骨架缺少页面插槽：${screen.id}`);
    if (context.onOutput) context.onOutput(`OpenPencil 正在构建页面：${screen.name}\n`);
    try {
      const rendered = await renderWithRepair(core, figma, blueprint, screen, slotId, settings, context, options);
      const finished = await reviewAndPolish(core, figma, graph, blueprint, screen, rendered, settings, context, options, previewDir);
      fs.writeFileSync(path.join(jsxDir, `${screen.id}.jsx`), finished.jsx);
      const mechanical = inspectRenderedScreen(figma, blueprint, screen, finished.id);
      records.push({ screenId: screen.id, name: screen.name, nodeId: finished.id, attempts: finished.attempts, mechanical, review: finished.review, verification: finished.verification, polished: !!finished.polished, preview: `.taskflow/design/previews/${screen.id}.png` });
    } catch (error) {
      records.push({ screenId: screen.id, name: screen.name, failed: true, attempts: error.attempts, error: { code: error.code || 'OPENPENCIL_AGENT_FAILED', message: error.message, review: error.review } });
      const failedReport = { schemaVersion: 1, generator: 'openpencil-jsx-agent', status: 'failed', generatedAt: new Date().toISOString(), rootId: skeleton.id, records, visualReview: visualReviewSummary(records, visualReview), failure: records.at(-1).error };
      await persistDraft(core, graph, skeleton.id, designDir, failedReport);
      throw error;
    }
  }

  const page = graph.getPages()[0];
  const root = figma.currentPage.findOne((node) => node.id === skeleton.id);
  if (!root) throw new Error('OpenPencil Design Agent 根节点丢失');
  const overlap = await overlapTool.execute(figma, { severity: 'major', include_absolute: false, limit: 200 });
  const overlapGroups = classifyOverlapFindings(figma, root.id, overlap);
  if (overlapGroups.blocking.length) {
    const failure = { code: 'OPENPENCIL_OVERLAP_GATE_FAILED', message: `OpenPencil 结构门禁发现 ${overlapGroups.blocking.length} 个真实重叠或溢出问题` };
    const failedReport = { schemaVersion: 1, generator: 'openpencil-jsx-agent', status: 'failed', generatedAt: new Date().toISOString(), rootId: root.id, records, overlap, overlapGate: overlapGroups, visualReview: visualReviewSummary(records, visualReview), failure };
    await persistDraft(core, graph, root.id, designDir, failedReport);
    const error = new Error(failure.message);
    error.code = failure.code;
    throw error;
  }

  const sourceJSX = await getJSXTool.execute(figma, { id: root.id });
  const figBytes = await core.exportFigFile(graph);
  const previewBytes = await core.headlessRenderNodes(graph, page.id, [root.id], { scale: 0.5 });
  const figPath = path.join(designDir, 'source.fig');
  fs.writeFileSync(figPath, figBytes);
  fs.writeFileSync(path.join(designDir, 'source.jsx'), typeof sourceJSX === 'string' ? sourceJSX : String(sourceJSX.jsx || sourceJSX.code || JSON.stringify(sourceJSX, null, 2)));
  fs.writeFileSync(path.join(designDir, 'preview.png'), previewBytes);
  const report = { schemaVersion: 1, generator: 'openpencil-jsx-agent', status: 'passed', generatedAt: new Date().toISOString(), rootId: root.id, records, overlap, visualReview: visualReviewSummary(records, visualReview) };
  fs.writeFileSync(path.join(designDir, 'agent-report.json'), JSON.stringify(report, null, 2));
  return { figPath, bytes: Buffer.byteLength(figBytes), rootId: root.id, records, overlap, report };
}

module.exports = {
  loadOpenPencilCore,
  createSkeletonJSX,
  validateDesignJSX,
  screenSize,
  generateWithDesignAgent,
  requestScreenJSX,
  runtimeRoot,
  configureHostFonts,
  inspectRenderedScreen,
  visualReviewSummary,
  analyzeGeneratedCopy,
  normalizeLayoutJSX,
  normalizeDecorativeGeometry,
  classifyRenderWarnings,
  classifyOverlapFindings,
  inspectScreenOverlaps,
  renderWithRepair,
  selectVisualReviewSections,
  buildVisualReviewBundle,
};
