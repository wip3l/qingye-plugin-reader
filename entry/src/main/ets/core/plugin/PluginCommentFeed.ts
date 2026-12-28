import { ReaderCommentCard, ReaderCommentCards, ReaderCommentCardsResult, ReaderCommentReply } from '../reader/ReaderCommentCards';
import { ReaderCommentCardsFeed } from '../reader/ReaderCommentCardsReader';
import { PluginThought, PluginThoughtSheet } from './PluginThoughtSheet';

/**
 * 插件给的评论放进整屏卡片：卡片编号是它在列表里的次序（从 1 起），更多评论和回复用到时再向插件要。
 * 长度、条数和图片地址在 PluginThoughtSheet 里已经收过口。
 */
export class PluginCommentFeed implements ReaderCommentCardsFeed {
  /** 整屏卡片一排放得下的配图数。 */
  private static readonly MAX_IMAGES: number = 3;
  private readonly sheet: PluginThoughtSheet;
  private cards: ReaderCommentCard[] = [];

  constructor(sheet: PluginThoughtSheet) {
    this.sheet = sheet;
    this.take();
  }

  result(): ReaderCommentCardsResult {
    const result = new ReaderCommentCardsResult();
    result.state = this.cards.length > 0 ? 'ready' : 'empty';
    result.total = this.sheet.total > 0 ? `${this.sheet.total}` : '';
    result.more = this.sheet.hasMore;
    result.cards = this.cards.slice();
    return result;
  }

  async more(): Promise<ReaderCommentCardsResult> {
    await this.sheet.more();
    this.take();
    return this.result();
  }

  /** 插件没有给出回复时返回 null，入口留着可以再点。 */
  async expand(id: number): Promise<ReaderCommentCardsResult | null> {
    const thought = this.sheet.thoughts[id - 1];
    if (!thought || !this.sheet.canReply(thought)) return null;
    const replies = await this.sheet.replies(thought);
    if (replies.length === 0) return null;
    // 换一个新对象：列表靠内容变没变来决定要不要重画这一条。
    const card = PluginCommentFeed.card(thought, id, false);
    card.replies = replies.map((item: PluginThought): ReaderCommentReply => {
      const reply = new ReaderCommentReply();
      reply.name = item.author;
      reply.text = item.content;
      reply.images = item.images.slice(0, PluginCommentFeed.MAX_IMAGES);
      reply.time = item.time;
      reply.likes = PluginCommentFeed.likes(item);
      return reply;
    });
    this.cards[id - 1] = card;
    return this.result();
  }

  private take(): void {
    for (let index = this.cards.length; index < this.sheet.thoughts.length; index++) {
      const thought = this.sheet.thoughts[index];
      this.cards.push(PluginCommentFeed.card(thought, index + 1, this.sheet.canReply(thought)));
    }
  }

  /** 没给点赞数时是 -1，不能当成数字写出来。 */
  private static likes(thought: PluginThought): string {
    return thought.likes > 0 ? ReaderCommentCards.countText(thought.likes) : '';
  }

  private static card(thought: PluginThought, id: number, canExpand: boolean): ReaderCommentCard {
    const card = new ReaderCommentCard();
    card.id = id;
    card.name = thought.author;
    card.avatar = thought.avatar;
    card.text = thought.content;
    card.images = thought.images.slice(0, PluginCommentFeed.MAX_IMAGES);
    card.time = thought.time;
    card.likes = PluginCommentFeed.likes(thought);
    card.replyCount = ReaderCommentCards.countText(thought.replyCount);
    card.canExpand = canExpand;
    return card;
  }
}
