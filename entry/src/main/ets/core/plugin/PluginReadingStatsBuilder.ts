import {
  PluginReadingBook,
  PluginReadingDay,
  PluginReadingSession,
  PluginReadingSessionPage,
  PluginReadingStats
} from '@legado/pluginengine';
import { ReadStatsSpanRow } from '../../model/data/AppDatabase';
import { BookReadStats } from '../stats/BookReadStats';

const HOUR_MS: number = 3600000;

/** 把阅读统计的记录整理成插件拿到的样子：按天、按时段、按书合计，或并成一次次的会话。 */
export class PluginReadingStatsBuilder {
  /** rows 按天读出来时没有起始时刻，includeHours 要配合按时段或逐条读出来的记录。 */
  static stats(rows: ReadStatsSpanRow[], includeHours: boolean, includeBooks: boolean): PluginReadingStats {
    const result: PluginReadingStats = { totalMs: 0, activeDays: 0, untimedMs: 0, days: [] };
    const days = new Map<string, PluginReadingDay>();
    const books = new Map<string, Map<string, PluginReadingBook>>();
    for (const row of rows) {
      if (row.durationMs <= 0) continue;
      let day = days.get(row.dayKey);
      let dayBooks = books.get(row.dayKey);
      if (!day || !dayBooks) {
        day = { dayKey: row.dayKey, durationMs: 0, bookCount: 0 };
        if (includeHours) day.hours = new Array<number>(24).fill(0);
        dayBooks = new Map<string, PluginReadingBook>();
        days.set(row.dayKey, day);
        books.set(row.dayKey, dayBooks);
      }
      result.totalMs += row.durationMs;
      day.durationMs += row.durationMs;
      if (row.startedAt <= 0) result.untimedMs += row.durationMs;
      else if (day.hours) PluginReadingStatsBuilder.addHours(day.hours, row);
      const book = dayBooks.get(row.bookUrl);
      if (book) {
        book.readMs += row.durationMs;
      } else {
        dayBooks.set(row.bookUrl, {
          bookUrl: row.bookUrl, name: row.name, author: row.author, onShelf: row.onShelf, readMs: row.durationMs
        });
      }
    }
    result.days = Array.from(days.values()).sort((a, b): number => a.dayKey < b.dayKey ? -1 : 1);
    result.activeDays = result.days.length;
    for (const day of result.days) {
      const list = Array.from((books.get(day.dayKey) || new Map<string, PluginReadingBook>()).values());
      day.bookCount = list.length;
      if (includeBooks) day.books = list.sort((a, b): number => b.readMs - a.readMs);
    }
    return result;
  }

  /** 合计过的行都落在同一刻钟里，整段记到那个钟点；单独一条的长记录按钟点拆开。 */
  private static addHours(hours: number[], row: ReadStatsSpanRow): void {
    if (!row.whole) {
      hours[new Date(row.startedAt).getHours()] += row.durationMs;
      return;
    }
    let cursor = row.startedAt;
    let left = row.durationMs;
    for (let i = 0; i < 24 && left > 0; i++) {
      const date = new Date(cursor);
      const toNextHour = HOUR_MS - (date.getMinutes() * 60000 + date.getSeconds() * 1000 + date.getMilliseconds());
      const part = Math.min(left, toNextHour);
      hours[date.getHours()] += part;
      cursor += part;
      left -= part;
    }
    if (left > 0) hours[new Date(cursor).getHours()] += left;
  }

  /**
   * 同一本书、同一台设备上相隔不超过 5 分钟的记录并成一次（与详情页的时间线同一个间隔），跨过零点也接着算。
   * rows 是逐条读出来的记录，顺序不限。
   */
  static sessions(rows: ReadStatsSpanRow[], offset: number, limit: number): PluginReadingSessionPage {
    const all: PluginReadingSession[] = [];
    const open = new Map<string, PluginReadingSession>();
    let untimedMs = 0;
    const timed = rows.filter((row): boolean => {
      if (row.durationMs > 0 && row.startedAt <= 0) untimedMs += row.durationMs;
      return row.durationMs > 0 && row.startedAt > 0;
    }).sort((a, b): number => a.startedAt - b.startedAt);
    for (const row of timed) {
      const key = `${row.deviceId}\n${row.bookUrl}`;
      const end = row.startedAt + row.durationMs;
      const current = open.get(key);
      if (current && row.startedAt - current.endedAt <= BookReadStats.SESSION_GAP_MS) {
        current.endedAt = Math.max(current.endedAt, end);
        current.durationMs += row.durationMs;
        continue;
      }
      const session: PluginReadingSession = {
        bookUrl: row.bookUrl, name: row.name, author: row.author, onShelf: row.onShelf, dayKey: row.dayKey,
        startedAt: row.startedAt, endedAt: end, durationMs: row.durationMs
      };
      open.set(key, session);
      all.push(session);
    }
    all.sort((a, b): number => b.startedAt - a.startedAt);
    const page = all.slice(offset, offset + limit);
    return { sessions: page, hasMore: offset + page.length < all.length, untimedMs };
  }
}
