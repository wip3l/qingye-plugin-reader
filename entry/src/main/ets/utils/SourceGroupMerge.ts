/** 名字相近的一组书源分组。 */
export class SimilarSourceGroups {
  label: string = '';
  groups: string[] = [];
}

/** 书源分组合并的规则：哪些分组名字相近、合并后默认叫什么、排在哪里。只算不存，读写在 BookSourceGroupStore。 */
export class SourceGroupMerge {
  /**
   * 找出名字相近的分组：去掉表情、括号、空格等符号，全角和大小写统一，再去掉结尾的“书源”“源”“分组”后相同就算相近
   * （“小说”“📖 小说”“【小说】”“小说源”）。fold 传繁→简转换，“小說”也算；字典读不出来时传 null，按原字比。
   * 只有一个分组的不返回；顺序按第一个成员在 groups 里的位置。
   */
  static similar(groups: string[], counts: Record<string, number>,
    fold: ((text: string) => string) | null = null): SimilarSourceGroups[] {
    const byKey = new Map<string, string[]>();
    for (const group of groups) {
      const key = SourceGroupMerge.key(group, fold);
      if (!key) continue;
      const members = byKey.get(key);
      if (members) members.push(group);
      else byKey.set(key, [group]);
    }
    const result: SimilarSourceGroups[] = [];
    for (const members of Array.from(byKey.values())) {
      if (members.length < 2) continue;
      const item = new SimilarSourceGroups();
      item.groups = members;
      item.label = SourceGroupMerge.letters(SourceGroupMerge.defaultName(members, counts));
      result.push(item);
    }
    return result;
  }

  /** 合并后默认用书源最多的那个分组名；一样多时取排在前面的。 */
  static defaultName(groups: string[], counts: Record<string, number>): string {
    let name = '';
    let most = -1;
    for (const group of groups) {
      const count = counts[group] || 0;
      if (count > most) {
        name = group;
        most = count;
      }
    }
    return name;
  }

  /** 合并后的顺序：target 排在参与合并的分组（含同名的已有分组）里最靠前的位置，其余参与者拿掉。 */
  static mergedOrder(groups: string[], merged: string[], target: string): string[] {
    const result: string[] = [];
    let placed = false;
    for (const group of groups) {
      if (group !== target && merged.indexOf(group) < 0) {
        result.push(group);
      } else if (!placed) {
        result.push(target);
        placed = true;
      }
    }
    if (!placed) result.push(target);
    return result;
  }

  private static key(name: string, fold: ((text: string) => string) | null): string {
    const letters = SourceGroupMerge.letters(name).toLowerCase();
    const text = fold ? fold(letters) : letters;
    const trimmed = text.replace(/(书源|分组|源)$/, '');
    // 剩一个字就不去，免得“起源”和“起”算成相近。
    return trimmed.length >= 2 ? trimmed : text;
  }

  private static letters(name: string): string {
    return (name || '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  }
}
