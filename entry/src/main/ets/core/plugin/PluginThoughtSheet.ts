import {
  isPrivateOrLoopbackHost,
  matchesDomainAllowlist,
  PluginEngineHost,
  PluginManifest,
  PluginRegistry
} from '@legado/pluginengine';

/** 划线想法弹层里的一条想法或评论。 */
export class PluginThought {
  id: string = '';
  author: string = '';
  avatar: string = '';
  time: string = '';
  content: string = '';
  images: string[] = [];
  /** -1 表示没给，不显示。 */
  likes: number = -1;
  /** 大于 0 才显示评论入口。 */
  replyCount: number = 0;
}

/** annotationClick 的答复：handled 为 false 时宿主照常弹划线菜单；sheet 不为空时由宿主弹想法面板。 */
export class PluginAnnotationClickReply {
  handled: boolean = false;
  sheet: PluginThoughtSheet | null = null;

  constructor(handled: boolean, sheet: PluginThoughtSheet | null = null) {
    this.handled = handled;
    this.sheet = sheet;
  }
}

/** 插件返回数据、宿主画的“划线想法”面板，也用来画插件的段评；更多内容和回复用到时再向插件要。 */
export class PluginThoughtSheet {
  static readonly COPY: string = 'copy';
  static readonly UNDERLINE: string = 'underline';
  static readonly NOTE: string = 'note';
  static readonly EXCERPT: string = 'excerpt';
  static readonly LISTEN: string = 'listen';
  private static readonly ACTIONS: string[] = ['copy', 'underline', 'note', 'excerpt', 'listen'];
  private static readonly MAX_BATCH: number = 200;
  private static readonly HANDLER: RegExp = /^[A-Za-z_$][\w$]{0,63}$/;

  pluginId: string = '';
  title: string = '';
  subtitle: string = '';
  quote: string = '';
  actions: string[] = [];
  thoughts: PluginThought[] = [];
  hasMore: boolean = false;
  /** 点开的是段评：原文和操作由阅读页给，措辞也用“评论”“回复”。 */
  comment: boolean = false;
  /** 评论总数，-1 表示没给。 */
  total: number = -1;
  private moreHandler: string = '';
  private repliesHandler: string = '';
  private state: unknown = null;
  /** 每次再向插件要数据时带上的公共字段。 */
  private request: Record<string, unknown> = {};

  static parse(pluginId: string, raw: unknown, quote: string, request: Record<string, unknown>): PluginThoughtSheet | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const sheet = new PluginThoughtSheet();
    sheet.pluginId = pluginId;
    sheet.request = request;
    sheet.title = PluginThoughtSheet.text(record['title'], 24) || '划线想法';
    sheet.subtitle = PluginThoughtSheet.text(record['subtitle'], 60);
    sheet.quote = PluginThoughtSheet.text(record['quote'], 2000) || quote;
    const actions = record['actions'];
    if (Array.isArray(actions)) {
      sheet.actions = PluginThoughtSheet.ACTIONS.filter((item: string): boolean => actions.includes(item));
    }
    sheet.thoughts = PluginThoughtSheet.list(pluginId, record['thoughts']);
    sheet.moreHandler = PluginThoughtSheet.handler(record['moreHandler']);
    sheet.repliesHandler = PluginThoughtSheet.handler(record['repliesHandler']);
    sheet.hasMore = record['hasMore'] === true && !!sheet.moreHandler;
    sheet.state = record['state'] ?? null;
    return sheet;
  }

  /** 互动标记点开后的评论。标题没给就留空，由阅读页按段评、本章说来写；raw 不是评论数据时返回 null。 */
  static parseComments(pluginId: string, raw: unknown, request: Record<string, unknown>): PluginThoughtSheet | null {
    const sheet = PluginThoughtSheet.parse(pluginId, raw, '', request);
    if (!sheet) return null;
    const record = raw as Record<string, unknown>;
    if (!Array.isArray(record['thoughts'])) return null;
    sheet.comment = true;
    sheet.title = PluginThoughtSheet.text(record['title'], 24);
    sheet.quote = '';
    sheet.actions = [];
    sheet.total = PluginThoughtSheet.count(record['total'], -1);
    return sheet;
  }

  canReply(thought: PluginThought): boolean {
    return !!this.repliesHandler && !!thought.id && thought.replyCount > 0;
  }

  async more(): Promise<PluginThought[]> {
    const data = await this.ask(this.moreHandler, { loaded: this.thoughts.length });
    const added = PluginThoughtSheet.list(this.pluginId, data['thoughts']);
    this.thoughts = this.thoughts.concat(added);
    if (data['state'] !== undefined) this.state = data['state'];
    // 说还有却一条都没给：不再继续要，免得一直转。
    this.hasMore = data['hasMore'] === true && added.length > 0;
    return added;
  }

  async replies(thought: PluginThought): Promise<PluginThought[]> {
    return PluginThoughtSheet.list(this.pluginId, (await this.ask(this.repliesHandler, { thoughtId: thought.id }))['thoughts']);
  }

  private async ask(handler: string, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await PluginRegistry.getInstance().invokePlugin<unknown>(this.pluginId, handler,
      { ...this.request, ...extra, state: this.state }, { cpuTimeoutMs: 2000, wallTimeoutMs: 20000, interactive: true });
    const data = result.data;
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
  }

  private static list(pluginId: string, raw: unknown): PluginThought[] {
    if (!Array.isArray(raw)) return [];
    const image = PluginThoughtSheet.imageFilter(pluginId);
    const result: PluginThought[] = [];
    for (const item of raw.slice(0, PluginThoughtSheet.MAX_BATCH) as unknown[]) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      const thought = new PluginThought();
      thought.id = typeof record['id'] === 'number' ? `${record['id']}` : PluginThoughtSheet.text(record['id'], 200);
      thought.author = PluginThoughtSheet.text(record['author'], 60) || '匿名';
      thought.avatar = image(record['avatar']);
      thought.time = PluginThoughtSheet.text(record['time'], 40);
      thought.content = PluginThoughtSheet.text(record['content'], 10000);
      const images = record['images'];
      if (Array.isArray(images)) {
        thought.images = (images as unknown[]).slice(0, 9)
          .map((url: unknown): string => image(url)).filter((url: string): boolean => !!url);
      }
      thought.likes = PluginThoughtSheet.count(record['likes'], -1);
      thought.replyCount = PluginThoughtSheet.count(record['replyCount'], 0);
      if (thought.content || thought.images.length > 0) result.push(thought);
    }
    return result;
  }

  /** 给这个插件的图片地址把关：能用的原样返回，不能用的变成空串。 */
  static imageFilter(pluginId: string): (raw: unknown) => string {
    const manifest = PluginRegistry.getInstance().getPlugin(pluginId)?.manifest;
    const domains = manifest ? PluginThoughtSheet.imageDomains(manifest) : [];
    const lan = !!manifest && manifest.permissions.includes('network.lan');
    return (raw: unknown): string => PluginThoughtSheet.image(raw, domains, lan);
  }

  /** 图片由宿主去取，所以只认插件本来就能访问的网站；没有联网权限时只认内联图片。 */
  private static imageDomains(manifest: PluginManifest): string[] {
    if (!manifest.permissions.includes('network')) return [];
    const port = PluginEngineHost.port();
    return manifest.domains.concat(port.getPluginDomainGrants ? port.getPluginDomainGrants(manifest.id) : []);
  }

  private static image(raw: unknown, domains: string[], lan: boolean): string {
    const url = typeof raw === 'string' ? raw.trim() : '';
    if (/^data:image\/[\w.+-]+;base64,/i.test(url)) return url;
    const host = /^https:\/\/([^\/?#@\\\s]+)(?=[\/?#]|$)/i.exec(url);
    if (!host || (!lan && isPrivateOrLoopbackHost(host[1]))) return '';
    return matchesDomainAllowlist(host[1].toLowerCase(), domains) ? url : '';
  }

  private static handler(raw: unknown): string {
    return typeof raw === 'string' && PluginThoughtSheet.HANDLER.test(raw) ? raw : '';
  }

  private static count(raw: unknown, fallback: number): number {
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
  }

  private static text(raw: unknown, limit: number): string {
    return typeof raw === 'string' ? raw.trim().slice(0, limit) : '';
  }
}
