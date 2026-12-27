import { BookSource, ReaderActionMarker } from '@legado/sourceengine';

/** 阅读页什么时候提示登录：只在这一章（或目录）因为没登录才看不到时，不因为书源支持登录就一直列着。 */
export class ReaderLoginGate {
  /** 整章不超过这么多字时按提示页看待，全文都找；更长的只看末尾，试读章节的登录提示放在那里。 */
  private static readonly NOTICE_PAGE_CHARS: number = 600;
  private static readonly TAIL_CHARS: number = 120;
  private static readonly VERIFY: RegExp = /需要先完成网页验证/;
  /** 应用自己写的失败页，见 ReadBook 的 loadContent、refreshCurrentChapter、buildBookPreview。 */
  private static readonly FAILED: RegExp = /章节正文(?:加载|刷新)失败|暂未解析出目录|书籍或目录加载失败/;
  private static readonly NETWORK: RegExp = /网络请求(?:暂时)?失败|超时|timed? ?out/i;
  /** 只有书源的提示会这么写，小说正文里不会出现，多长都算。 */
  private static readonly SOURCE_NOTICE: RegExp =
    /免登[录陆]访问次数|继续阅读请登[录陆]|请登[录陆]后刷新|当前书源需要登[录陆]|书源登[录陆]面板/;
  private static readonly NOTICE: RegExp =
    /请(?:您)?(?:先|重新)?登[录陆]|需要?(?:先)?登[录陆]|登[录陆]后|未登[录陆]|登[录陆](?:信息)?已?(?:失效|过期)|账号信息异常/;

  /** 书源有没有可以登录的地方。规则里提到登录也算，这类书源没有单独声明登录地址。 */
  static supported(source: BookSource | null): boolean {
    if (!source) return false;
    if (ReaderLoginGate.declared(source)) return true;
    const rules = `${source.jsLib || ''}\n${source.searchUrl || ''}\n${source.exploreUrl || ''}\n` +
      `${source.bookInfoRule?.init || ''}\n${source.tocRule?.chapterList || ''}\n${source.contentRule?.content || ''}`;
    return /loginCheck|loginUrl|loginUi|book-source-login|请先登[录陆]|需要登[录陆]|账号登[录陆]|网页登录|登[录陆]后/i.test(rules);
  }

  private static declared(source: BookSource): boolean {
    return [source.loginUrl, source.loginUi, source.loginCheckJs, source.loginHeader]
      .some((value: string): boolean => !!String(value || '').trim());
  }

  /** content 是阅读页正在显示的这一章（含失败提示），error 是这一章最近一次取正文失败的原因。 */
  static needed(source: BookSource | null, content: string, error: string): boolean {
    if (!source) return false;
    const text = ReaderActionMarker.strip(content || '', false).trim();
    if (ReaderLoginGate.VERIFY.test(text)) return true;
    if (ReaderLoginGate.FAILED.test(text)) {
      const reason = `${error || ''}\n${text}`;
      if (ReaderLoginGate.NOTICE.test(reason)) return ReaderLoginGate.supported(source);
      // 书源没说原因时，声明了登录的书源多半是登录失效；断网、超时与登录无关。
      return ReaderLoginGate.declared(source) && !ReaderLoginGate.NETWORK.test(reason);
    }
    if (!ReaderLoginGate.supported(source)) return false;
    if (ReaderLoginGate.SOURCE_NOTICE.test(text)) return true;
    return ReaderLoginGate.NOTICE.test(text.length <= ReaderLoginGate.NOTICE_PAGE_CHARS ? text :
      text.substring(text.length - ReaderLoginGate.TAIL_CHARS));
  }

  /**
   * 待完成的网页验证全应用只存一份，搜索别的书源、自定义朗读音色也会写。ownerUrl 是写它的书源；
   * 规则引擎里有的地方不写书源，留下的是上一次的，所以书源对不上时再看网址是不是同一个网站。
   */
  static ownsVerification(source: BookSource | null, verificationUrl: string, ownerUrl: string): boolean {
    if (!source || !ownerUrl || ownerUrl === source.bookSourceUrl) return true;
    const site = ReaderLoginGate.site(verificationUrl);
    return !!site && [source.bookSourceUrl, source.loginUrl].some((url: string): boolean => {
      const own = ReaderLoginGate.site(url);
      return !!own && (own === site || own.endsWith(`.${site}`) || site.endsWith(`.${own}`));
    });
  }

  private static site(url: string): string {
    const match = String(url || '').match(/^\s*https?:\/\/([^\/?#:\s]+)/i);
    if (!match) return '';
    const host = match[1].toLowerCase();
    const labels = host.split('.');
    return labels.length > 2 && !/^[\d.]+$/.test(host) ? labels.slice(1).join('.') : host;
  }
}
