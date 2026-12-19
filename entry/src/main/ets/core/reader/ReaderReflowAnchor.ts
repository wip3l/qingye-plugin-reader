/**
 * 正文被插件改写后重排，把原来的阅读位置换算到新正文里。只看读者看得见的字：
 * 传入的两段文本里，宿主标记须已换成等长空格（下标仍与原文一致），空白不参与比对。
 * 新正文里中间插了段落、改了几个字都能找回；完全对不上时按可见字数算。
 */
export class ReaderReflowAnchor {
  private static readonly SNIPPET: number = 24;
  /** 页首那几个字恰好被改写时，改用后面的字定位再退回来。 */
  private static readonly LOOKAHEAD: number[] = [0, 24, 60, 120, 240];

  static map(from: string, offset: number, to: string): number {
    if (!to || offset <= 0) return 0;
    if (from === to) return Math.min(offset, to.length);
    const before = ReaderReflowAnchor.compact(from);
    const after = ReaderReflowAnchor.compact(to);
    if (after.text.length === 0) return 0;
    const start = ReaderReflowAnchor.lowerBound(before.positions, offset);
    for (const ahead of ReaderReflowAnchor.LOOKAHEAD) {
      const snippet = before.text.substring(start + ahead, start + ahead + ReaderReflowAnchor.SNIPPET);
      if (snippet.length < 4) break;
      const found = ReaderReflowAnchor.nearest(after.text, snippet, start + ahead);
      if (found >= 0) return after.positions[Math.max(0, found - ahead)];
    }
    return start < after.positions.length ? after.positions[start] : to.length;
  }

  /** 离预期位置最近的一处；同一句话在一章里重复出现时不会跳到远处那句。 */
  private static nearest(text: string, snippet: string, expected: number): number {
    const next = text.indexOf(snippet, Math.max(0, expected));
    const previous = text.lastIndexOf(snippet, Math.max(0, expected));
    if (next < 0) return previous;
    if (previous < 0) return next;
    return expected - previous <= next - expected ? previous : next;
  }

  /** 第一个不小于 value 的下标。 */
  private static lowerBound(sorted: number[], value: number): number {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle] < value) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  private static compact(source: string): ReaderReflowText {
    const out = new ReaderReflowText();
    const runs: string[] = [];
    let runStart = -1;
    for (let index = 0; index < source.length; index++) {
      const code = source.charCodeAt(index);
      const blank = code <= 0x20 || code === 0xa0 || code === 0x3000 || code === 0xfeff ||
        (code >= 0x2000 && code <= 0x200f);
      if (blank) {
        if (runStart >= 0) runs.push(source.substring(runStart, index));
        runStart = -1;
        continue;
      }
      if (runStart < 0) runStart = index;
      out.positions.push(index);
    }
    if (runStart >= 0) runs.push(source.substring(runStart));
    out.text = runs.join('');
    return out;
  }
}

class ReaderReflowText {
  text: string = '';
  /** text 第 i 个字在原文里的下标。 */
  positions: number[] = [];
}
