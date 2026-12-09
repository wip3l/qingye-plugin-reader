import { BookMarkStatus } from '../../model/book/BookMark';
import {
  ReadingTicket,
  ReadingTicketRules,
  TicketAccentRules,
  TicketMedia,
  TicketShapeSpec
} from './ReadingTicket';

export const TICKET_TEMPLATE_MAX_NODES: number = 200;
export const TICKET_TEMPLATE_MAX_DEPTH: number = 12;
export const TICKET_DESIGN_WIDTH: number = 300;

export const TICKET_NODE_TYPES: string[] = [
  'column',
  'row',
  'stack',
  'box',
  'text',
  'cover',
  'image',
  'divider',
  'barcode',
  'qrcode',
  'stamp',
  'logTable',
  'heatmap',
  'spacer'
];

export class TicketTemplateInsets {
  top: number = 0;
  right: number = 0;
  bottom: number = 0;
  left: number = 0;
}

export class TicketTemplateGradient {
  angle: number = 180;
  repeating: boolean = false;
  colors: string[] = [];
  stops: number[] = [];
}

export class TicketTemplateShape {
  corner: number = 0;
  /** 缺口圆心距顶边（设计单位 300）；< 0 表示不按顶边定位。 */
  notchY: number = -1;
  /** 缺口圆心距底边（设计单位 300）；> 0 时按 totalHeight - notchFromBottom * k 定位。 */
  notchFromBottom: number = -1;
  notchR: number = 0;
  scallopR: number = 0;
  scallopStep: number = 0;
  topScallops: boolean = false;
  bottomScallops: boolean = false;
}

export class TicketTemplateNode {
  type: string = 'box';
  when: string = '';
  /** 尺寸：> 0 为设计单位；-1 为 100%（full）；0 为自适应。 */
  width: number = 0;
  height: number = 0;
  aspectRatio: number = 0;
  weight: number = 0;
  padding: TicketTemplateInsets = new TicketTemplateInsets();
  margin: TicketTemplateInsets = new TicketTemplateInsets();
  backgroundColor: string = '';
  gradient: TicketTemplateGradient | null = null;
  borderRadius: number = 0;
  borderWidth: number = 0;
  borderTop: number = 0;
  borderRight: number = 0;
  borderBottom: number = 0;
  borderLeft: number = 0;
  borderColor: string = '';
  borderStyle: string = 'solid';
  opacity: number = 1;
  rotate: number = 0;
  clip: boolean = false;
  align: string = 'start';
  justify: string = 'start';
  space: number = 0;
  hasPosition: boolean = false;
  posX: number = 0;
  posY: number = 0;
  children: TicketTemplateNode[] = [];

  // text
  text: string = '';
  fallback: string = '';
  fontSize: number = 12;
  fontWeight: string = 'normal';
  fontFamily: string = '';
  color: string = '';
  letterSpacing: number = 0;
  lineHeight: number = 0;
  maxLines: number = 0;
  textAlign: string = 'start';
  tnum: boolean = false;
  uppercase: boolean = false;

  // image
  src: string = '';
  fit: string = 'contain';
  tint: string = '';

  // divider
  thickness: number = 1;
  dashed: boolean = false;
  dots: boolean = false;
  dotCount: number = 18;
  dotSize: number = 4;

  // barcode / qrcode
  count: number = 30;
  bgColor: string = '#FFFFFF';
  size: number = 48;
  cells: number = 9;

  // stamp
  stampShape: string = 'circle';

  // logTable
  headerColor: string = '';
  lineColor: string = '';
  dateColor: string = '';
  maxRows: number = 6;
  fixedRows: number = 0;
  showFinishRow: boolean = false;
  stampTilt: boolean = false;

  // heatmap
  heatColors: string[] = [];
  columns: number = 7;
}

export class TicketTemplateDoc {
  version: number = 1;
  backgroundColor: string = '#F7F1E3';
  backgroundImage: string = '';
  backgroundFit: string = 'cover';
  backPaperColor: string = '#FBF8F1';
  backEnglish: boolean = false;
  shape: TicketTemplateShape = new TicketTemplateShape();
  root: TicketTemplateNode = new TicketTemplateNode();
}

export class TicketTemplateBackInput {
  quote: string = '';
  annotationCount: number = 0;
  calendar: number[] = [];
  calendarEndKey: string = '';
}

class ParseCounter {
  nodes: number = 0;
}

function asRecord(val: Object | null | undefined): Record<string, Object> | null {
  if (val === null || val === undefined || typeof val !== 'object' || Array.isArray(val)) {
    return null;
  }
  return val as Record<string, Object>;
}

function asString(val: Object | null | undefined, fallback: string = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNumber(val: Object | null | undefined, fallback: number = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return fallback;
}

function asBool(val: Object | null | undefined, fallback: boolean = false): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseDimension(val: Object | null | undefined): number {
  if (val === 'full' || val === '100%') return -1;
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return clamp(val, 0.5, 2000);
  }
  return 0;
}

function parseInsets(val: Object | null | undefined): TicketTemplateInsets {
  const out = new TicketTemplateInsets();
  if (typeof val === 'number' && Number.isFinite(val)) {
    const n = clamp(val, -200, 200);
    out.top = n;
    out.right = n;
    out.bottom = n;
    out.left = n;
    return out;
  }
  if (Array.isArray(val)) {
    const arr = val as Object[];
    if (arr.length === 2) {
      const v = clamp(asNumber(arr[0], 0), -200, 200);
      const h = clamp(asNumber(arr[1], 0), -200, 200);
      out.top = v;
      out.bottom = v;
      out.left = h;
      out.right = h;
      return out;
    }
    if (arr.length === 4) {
      out.top = clamp(asNumber(arr[0], 0), -200, 200);
      out.right = clamp(asNumber(arr[1], 0), -200, 200);
      out.bottom = clamp(asNumber(arr[2], 0), -200, 200);
      out.left = clamp(asNumber(arr[3], 0), -200, 200);
      return out;
    }
  }
  const obj = asRecord(val);
  if (obj) {
    out.top = clamp(asNumber(obj['top'], 0), -200, 200);
    out.right = clamp(asNumber(obj['right'], 0), -200, 200);
    out.bottom = clamp(asNumber(obj['bottom'], 0), -200, 200);
    out.left = clamp(asNumber(obj['left'], 0), -200, 200);
  }
  return out;
}

export function normalizeTemplateAssetPath(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\\/g, '/');
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.includes(':') || trimmed.includes('\0')) {
    throw new Error(`模板素材路径不合法: ${raw}`);
  }
  const parts: string[] = [];
  for (const seg of trimmed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      throw new Error(`模板素材路径禁止包含上级目录跳转: ${raw}`);
    }
    parts.push(seg);
  }
  if (parts.length === 0) {
    throw new Error(`模板素材路径为空: ${raw}`);
  }
  return parts.join('/');
}

function parseShape(raw: Object | null | undefined): TicketTemplateShape {
  const shape = new TicketTemplateShape();
  const obj = asRecord(raw);
  if (!obj) return shape;
  shape.corner = clamp(asNumber(obj['corner'], 0), 0, 80);
  shape.notchY = obj['notchY'] !== undefined ? clamp(asNumber(obj['notchY'], -1), -1, 1200) : -1;
  shape.notchFromBottom = obj['notchFromBottom'] !== undefined
    ? clamp(asNumber(obj['notchFromBottom'], -1), -1, 1200)
    : -1;
  shape.notchR = clamp(asNumber(obj['notchR'], 0), 0, 40);
  shape.scallopR = clamp(asNumber(obj['scallopR'], 0), 0, 24);
  shape.scallopStep = clamp(asNumber(obj['scallopStep'], 0), 0, 80);
  shape.topScallops = asBool(obj['topScallops'], false);
  shape.bottomScallops = asBool(obj['bottomScallops'], false);
  return shape;
}

function parseGradient(raw: Object | null | undefined): TicketTemplateGradient | null {
  const obj = asRecord(raw);
  if (!obj || !Array.isArray(obj['colors'])) return null;
  const rawColors = obj['colors'] as Object[];
  const colors: string[] = [];
  for (const item of rawColors.slice(0, 8)) {
    const c = asString(item).trim();
    if (c) colors.push(c);
  }
  if (colors.length < 2) return null;
  const grad = new TicketTemplateGradient();
  grad.angle = asNumber(obj['angle'], 180);
  grad.repeating = asBool(obj['repeating'], false);
  grad.colors = colors;
  if (Array.isArray(obj['stops'])) {
    const rawStops = obj['stops'] as Object[];
    const stops: number[] = [];
    for (const s of rawStops.slice(0, colors.length)) {
      stops.push(clamp(asNumber(s, 0), 0, 1));
    }
    if (stops.length === colors.length) {
      grad.stops = stops;
    }
  }
  return grad;
}

function parseNode(raw: Object | null | undefined, depth: number, counter: ParseCounter): TicketTemplateNode {
  if (depth > TICKET_TEMPLATE_MAX_DEPTH) {
    throw new Error(`票面模板嵌套层级超过上限（${TICKET_TEMPLATE_MAX_DEPTH}）`);
  }
  counter.nodes++;
  if (counter.nodes > TICKET_TEMPLATE_MAX_NODES) {
    throw new Error(`票面模板节点总数超过上限（${TICKET_TEMPLATE_MAX_NODES}）`);
  }
  const obj = asRecord(raw);
  if (!obj) {
    throw new Error('票面模板节点必须是 JSON 对象');
  }
  const type = asString(obj['type']).trim();
  if (!TICKET_NODE_TYPES.includes(type)) {
    throw new Error(`不支持的票面模板节点类型: ${type || '(空)'}`);
  }
  const node = new TicketTemplateNode();
  node.type = type;
  node.when = asString(obj['when']).trim();
  node.width = parseDimension(obj['width']);
  node.height = parseDimension(obj['height']);
  node.aspectRatio = clamp(asNumber(obj['aspectRatio'], 0), 0, 10);
  node.weight = clamp(asNumber(obj['weight'], 0), 0, 100);
  node.padding = parseInsets(obj['padding']);
  node.margin = parseInsets(obj['margin']);
  node.backgroundColor = asString(obj['backgroundColor']).trim();
  node.gradient = parseGradient(obj['gradient']);
  node.borderRadius = clamp(asNumber(obj['borderRadius'], 0), 0, 150);
  node.borderWidth = clamp(asNumber(obj['borderWidth'], 0), 0, 20);
  node.borderTop = clamp(asNumber(obj['borderTop'], 0), 0, 20);
  node.borderRight = clamp(asNumber(obj['borderRight'], 0), 0, 20);
  node.borderBottom = clamp(asNumber(obj['borderBottom'], 0), 0, 20);
  node.borderLeft = clamp(asNumber(obj['borderLeft'], 0), 0, 20);
  node.borderColor = asString(obj['borderColor']).trim();
  const bStyle = asString(obj['borderStyle'], 'solid').trim();
  node.borderStyle = (bStyle === 'dashed' || bStyle === 'dotted') ? bStyle : 'solid';
  node.opacity = clamp(asNumber(obj['opacity'], 1), 0, 1);
  node.rotate = clamp(asNumber(obj['rotate'], 0), -360, 360);
  node.clip = asBool(obj['clip'], false);
  const align = asString(obj['align'], 'start').trim();
  node.align = (align === 'center' || align === 'end') ? align : 'start';
  const justify = asString(obj['justify'], 'start').trim();
  node.justify = (justify === 'center' || justify === 'end' || justify === 'between' || justify === 'around')
    ? justify
    : 'start';
  node.space = clamp(asNumber(obj['space'], 0), 0, 120);
  if (obj['posX'] !== undefined || obj['posY'] !== undefined) {
    node.hasPosition = true;
    node.posX = clamp(asNumber(obj['posX'], 0), -600, 600);
    node.posY = clamp(asNumber(obj['posY'], 0), -1200, 1200);
  }

  // text
  node.text = asString(obj['text']);
  node.fallback = asString(obj['fallback']);
  node.fontSize = clamp(asNumber(obj['fontSize'], 12), 6, 96);
  const fw = asString(obj['fontWeight'], 'normal').trim();
  node.fontWeight = (fw === 'medium' || fw === 'bold' || fw === 'bolder') ? fw : 'normal';
  node.fontFamily = asString(obj['fontFamily']).trim();
  node.color = asString(obj['color']).trim();
  node.letterSpacing = clamp(asNumber(obj['letterSpacing'], 0), -4, 30);
  node.lineHeight = clamp(asNumber(obj['lineHeight'], 0), 0, 120);
  node.maxLines = Math.round(clamp(asNumber(obj['maxLines'], 0), 0, 40));
  const ta = asString(obj['textAlign'], 'start').trim();
  node.textAlign = (ta === 'center' || ta === 'end') ? ta : 'start';
  node.tnum = asBool(obj['tnum'], false);
  node.uppercase = asBool(obj['uppercase'], false);

  // image
  const rawSrc = asString(obj['src']).trim();
  if (rawSrc) {
    node.src = normalizeTemplateAssetPath(rawSrc);
  } else if (type === 'image') {
    throw new Error('image 节点必须提供包内素材相对路径 src');
  }
  const fit = asString(obj['fit'], 'contain').trim();
  node.fit = (fit === 'cover' || fit === 'fill') ? fit : 'contain';
  node.tint = asString(obj['tint']).trim();

  // divider
  node.thickness = clamp(asNumber(obj['thickness'], 1), 0.5, 24);
  node.dashed = asBool(obj['dashed'], false);
  node.dots = asBool(obj['dots'], false);
  node.dotCount = Math.round(clamp(asNumber(obj['dotCount'], 18), 4, 48));
  node.dotSize = clamp(asNumber(obj['dotSize'], 4), 1.5, 16);

  // barcode / qrcode
  node.count = Math.round(clamp(asNumber(obj['count'], 30), 10, 60));
  node.bgColor = asString(obj['bgColor'], '#FFFFFF').trim();
  node.size = clamp(asNumber(obj['size'], 48), 16, 200);
  node.cells = Math.round(clamp(asNumber(obj['cells'], 9), 7, 15));

  // stamp
  const sShape = asString(obj['stampShape'] ?? obj['shape'], 'circle').trim();
  node.stampShape = (sShape === 'rect' || sShape === 'oval') ? sShape : 'circle';

  // logTable
  node.headerColor = asString(obj['headerColor']).trim();
  node.lineColor = asString(obj['lineColor']).trim();
  node.dateColor = asString(obj['dateColor']).trim();
  node.maxRows = Math.round(clamp(asNumber(obj['maxRows'], 6), 1, 10));
  node.fixedRows = Math.round(clamp(asNumber(obj['fixedRows'], 0), 0, 10));
  node.showFinishRow = asBool(obj['showFinishRow'], false);
  node.stampTilt = asBool(obj['stampTilt'], false);

  // heatmap
  if (Array.isArray(obj['colors'])) {
    const hc: string[] = [];
    for (const c of (obj['colors'] as Object[]).slice(0, 5)) {
      const s = asString(c).trim();
      if (s) hc.push(s);
    }
    if (hc.length === 5) node.heatColors = hc;
  }
  node.columns = asNumber(obj['columns'], 7) >= 12 ? 14 : 7;

  if (Array.isArray(obj['children'])) {
    const rawChildren = obj['children'] as Object[];
    for (const child of rawChildren) {
      node.children.push(parseNode(child, depth + 1, counter));
    }
  }
  return node;
}

export function parseTicketTemplateDoc(rawText: string): TicketTemplateDoc {
  let parsed: Object | null = null;
  try {
    parsed = JSON.parse(rawText) as Object;
  } catch (e) {
    throw new Error(`票面模板 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`);
  }
  const obj = asRecord(parsed);
  if (!obj) {
    throw new Error('票面模板顶层必须是 JSON 对象');
  }
  const version = Math.round(asNumber(obj['version'], 1));
  if (version !== 1) {
    throw new Error(`不支持的票面模板版本: ${version}`);
  }
  const doc = new TicketTemplateDoc();
  doc.version = version;
  doc.backgroundColor = asString(obj['backgroundColor'], '#F7F1E3').trim() || '#F7F1E3';
  const bgImg = asString(obj['backgroundImage']).trim();
  doc.backgroundImage = bgImg ? normalizeTemplateAssetPath(bgImg) : '';
  const bgFit = asString(obj['backgroundFit'], 'cover').trim();
  doc.backgroundFit = (bgFit === 'contain' || bgFit === 'fill' || bgFit === 'tile') ? bgFit : 'cover';
  doc.backPaperColor = asString(obj['backPaperColor'], '#FBF8F1').trim() || '#FBF8F1';
  doc.backEnglish = asBool(obj['backEnglish'], false);
  doc.shape = parseShape(obj['shape']);
  const counter = new ParseCounter();
  doc.root = parseNode(obj['root'], 0, counter);
  return doc;
}

export class TicketTemplateShapeRules {
  /** 把模板的 300 设计单位轮廓换算为当前卡片宽高（vp）的 TicketShapeSpec。 */
  static toShapeSpec(shape: TicketTemplateShape, width: number, height: number): TicketShapeSpec | null {
    if (!(width > 0) || !(height > 0)) return null;
    const k = width / TICKET_DESIGN_WIDTH;
    const spec = new TicketShapeSpec();
    spec.width = width;
    spec.height = height;
    spec.corner = shape.corner * k;
    if (shape.notchFromBottom > 0) {
      spec.notchY = height - shape.notchFromBottom * k;
    } else if (shape.notchY >= 0) {
      spec.notchY = shape.notchY * k;
    } else {
      spec.notchY = -1;
    }
    spec.notchR = shape.notchR * k;
    spec.scallopR = shape.scallopR * k;
    spec.scallopStep = shape.scallopStep * k;
    spec.topScallops = shape.topScallops;
    spec.bottomScallops = shape.bottomScallops;
    return spec;
  }
}

function applyHexAlpha(hex: string, alphaHex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? `#${alphaHex}${hex.substring(1)}` : hex;
}

function statusHexOf(status: number): string {
  if (status === BookMarkStatus.READ) return '#B3352E';
  if (status === BookMarkStatus.READING) return '#2E5F9A';
  return '#7D7D7D';
}

export function resolveTicketColor(
  raw: string,
  ticket: ReadingTicket,
  fallback: string = '',
  notchColor: string = '#F5F5F5'
): string {
  const token = (raw || '').trim();
  if (!token) return fallback;
  const accent = ticket.accent || TicketAccentRules.FALLBACK;
  if (token === '@accent') return accent;
  if (token === '@accentSoft') return applyHexAlpha(accent, '24');
  if (token === '@accentMid') return applyHexAlpha(accent, '59');
  if (token === '@statusColor') return statusHexOf(ticket.status);
  if (token === '@statusSoft') return applyHexAlpha(statusHexOf(ticket.status), '29');
  if (token === '@notchColor') return notchColor || '#F5F5F5';
  return token;
}

function buildStarsText(rating: number): string {
  if (!(rating > 0)) return '';
  const full = Math.floor(rating / 2);
  const half = rating % 2 === 1 ? 1 : 0;
  const empty = Math.max(0, 5 - full - half);
  return '★'.repeat(full) + (half ? '☆' : '') + '☆'.repeat(empty);
}

export class TicketTemplateContext {
  readonly vars: Map<string, string> = new Map();
  readonly flags: Map<string, boolean> = new Map();

  static build(
    ticket: ReadingTicket,
    settings: Record<string, string | number | boolean | string[]> | null = null,
    back: TicketTemplateBackInput | null = null
  ): TicketTemplateContext {
    const ctx = new TicketTemplateContext();
    const durationParts = ReadingTicketRules.durationValue(ticket.totalMs);
    const durationJoined = durationParts.join(' ').trim();
    const arrival = ReadingTicketRules.arrivalText(ticket.status, ticket.bookType);
    const media = TicketMedia.of(ticket.bookType);
    const statusName = ticket.status === BookMarkStatus.READ
      ? 'read'
      : (ticket.status === BookMarkStatus.READING ? 'reading' : 'dropped');
    const anchorDay = ticket.endDayKey || ticket.startDayKey;
    const ratingStars = ticket.rating > 0 ? ticket.rating / 2 : 0;
    const ratingStr = ratingStars > 0 ? (Number.isInteger(ratingStars) ? `${ratingStars}` : ratingStars.toFixed(1)) : '';
    const quote = (back && back.quote ? back.quote : ticket.quote).trim();
    const review = ticket.review.trim();
    const annotationCount = back ? back.annotationCount : 0;

    ctx.vars.set('bookName', ticket.bookName || '');
    ctx.vars.set('author', ticket.author.trim() || '佚名');
    ctx.vars.set('authorRaw', ticket.author.trim());
    ctx.vars.set('originName', ticket.originName.trim());
    ctx.vars.set('number', ticket.number > 0 ? `${ticket.number}` : '');
    ctx.vars.set('numberText', ReadingTicketRules.numberText(ticket));
    ctx.vars.set('trainNumber', ReadingTicketRules.trainNumberText(ticket));
    ctx.vars.set('trainTripText', ticket.number > 0
      ? `第${ticket.number}次`
      : (ticket.status === BookMarkStatus.READING ? '进行中' : '未到站'));
    ctx.vars.set('borrowSummary', ticket.activeDays > 0
      ? `共 ${ticket.activeDays} 日 · ${durationJoined}`
      : '没有阅读记录');
    const range = ReadingTicketRules.rangeText(ticket);
    ctx.vars.set('rangeBracketed', range ? `— ${range} —` : '');
    ctx.vars.set('status', statusName);
    ctx.vars.set('stampText', ReadingTicketRules.stampText(ticket.status));
    ctx.vars.set('checkText', ReadingTicketRules.checkText(ticket.status));
    ctx.vars.set('typeLabel', TicketMedia.typeLabel(ticket.bookType));
    ctx.vars.set('durationLabel', TicketMedia.durationLabel(ticket.bookType));
    ctx.vars.set('sessionLabel', TicketMedia.sessionLabel(ticket.bookType));
    ctx.vars.set('duration', durationJoined);
    ctx.vars.set('durationValue', durationParts[0]);
    ctx.vars.set('durationUnit', durationParts[1]);
    ctx.vars.set('activeDays', ticket.activeDays > 0 ? `${ticket.activeDays}` : '—');
    ctx.vars.set('activeDaysText', ticket.activeDays > 0 ? `${ticket.activeDays} 天` : '—');
    ctx.vars.set('rating', ratingStr);
    ctx.vars.set('ratingText', ReadingTicketRules.ratingText(ticket.rating));
    ctx.vars.set('stars', buildStarsText(ticket.rating));
    ctx.vars.set('startDate', ReadingTicketRules.dottedDate(ticket.startDayKey));
    ctx.vars.set('endDate', ReadingTicketRules.dottedDate(ticket.endDayKey));
    ctx.vars.set('startDateIso', ticket.startDayKey);
    ctx.vars.set('endDateIso', ticket.endDayKey);
    ctx.vars.set('startMonthDay', ReadingTicketRules.monthDayText(ticket.startDayKey));
    ctx.vars.set('endMonthDay', ReadingTicketRules.monthDayText(ticket.endDayKey));
    ctx.vars.set('year', anchorDay ? anchorDay.substring(0, 4) : '');
    ctx.vars.set('rangeText', ReadingTicketRules.rangeText(ticket));
    ctx.vars.set('arrivalStation', arrival[0]);
    ctx.vars.set('arrivalSub', arrival[1]);
    ctx.vars.set('tags', ticket.tags.join(' · '));
    ctx.vars.set('tagLine', ReadingTicketRules.tagLine(ticket));
    ctx.vars.set('yearLine', ReadingTicketRules.yearLine(ticket));
    ctx.vars.set('summaryLine', ReadingTicketRules.summaryLine(ticket));
    ctx.vars.set('review', review);
    ctx.vars.set('quote', quote);
    ctx.vars.set('annotationCount', `${annotationCount}`);
    ctx.vars.set('calendarEndDate', back ? ReadingTicketRules.shortDate(back.calendarEndKey) : '');

    ctx.flags.set('isRead', ticket.status === BookMarkStatus.READ);
    ctx.flags.set('isReading', ticket.status === BookMarkStatus.READING);
    ctx.flags.set('isDropped', ticket.status === BookMarkStatus.DROPPED);
    ctx.flags.set('isNovel', media === TicketMedia.NOVEL);
    ctx.flags.set('isAudio', media === TicketMedia.AUDIO);
    ctx.flags.set('isComic', media === TicketMedia.COMIC);
    ctx.flags.set('rating', ticket.rating > 0);
    ctx.flags.set('number', ticket.number > 0);
    ctx.flags.set('review', review.length > 0);
    ctx.flags.set('quote', quote.length > 0);
    ctx.flags.set('tags', ticket.tags.length > 0);
    ctx.flags.set('log', ticket.log.length > 0);
    ctx.flags.set('author', ticket.author.trim().length > 0);
    ctx.flags.set('endDate', ticket.endDayKey.length > 0);
    ctx.flags.set('duration', ticket.totalMs > 0);

    if (settings) {
      for (const key of Object.keys(settings)) {
        const val = settings[key];
        const varKey = `setting.${key}`;
        if (typeof val === 'boolean') {
          ctx.vars.set(varKey, val ? 'true' : '');
          ctx.flags.set(varKey, val);
        } else if (typeof val === 'number') {
          ctx.vars.set(varKey, `${val}`);
          ctx.flags.set(varKey, val !== 0);
        } else if (typeof val === 'string') {
          ctx.vars.set(varKey, val);
          ctx.flags.set(varKey, val.trim().length > 0);
        } else if (Array.isArray(val)) {
          const joined = val.join(', ');
          ctx.vars.set(varKey, joined);
          ctx.flags.set(varKey, val.length > 0);
        }
      }
    }
    return ctx;
  }

  evaluateWhen(expr: string): boolean {
    const trimmed = (expr || '').trim();
    if (!trimmed) return true;
    const negate = trimmed.startsWith('!');
    const key = negate ? trimmed.substring(1).trim() : trimmed;
    let truthy = false;
    if (this.flags.has(key)) {
      truthy = this.flags.get(key) === true;
    } else if (this.vars.has(key)) {
      truthy = (this.vars.get(key) || '').trim().length > 0;
    }
    return negate ? !truthy : truthy;
  }

  interpolate(template: string, fallback: string = ''): string {
    const raw = template || '';
    const rendered = raw.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m: string, name: string): string => {
      return this.vars.get(name) || '';
    });
    if (rendered.trim().length > 0) return rendered;
    if (!fallback) return '';
    return fallback.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m: string, name: string): string => {
      return this.vars.get(name) || '';
    });
  }
}
