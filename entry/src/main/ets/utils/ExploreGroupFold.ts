/**
 * 发现分类按组收起 / 展开。只记用户点过的组：`+组` 为展开、`-组` 为收起；没点过的组用默认状态。
 * 分类不多时不提供收起，一眼能看完的列表收起来反而多一次点击。
 */
export class ExploreGroupFold {
  static readonly THRESHOLD: number = 20;

  static enabled(itemCount: number, groupCount: number): boolean {
    return groupCount > 1 && itemCount > ExploreGroupFold.THRESHOLD;
  }

  static collapsed(marks: string[], key: string, byDefault: boolean): boolean {
    if (marks.includes(`+${key}`)) return false;
    if (marks.includes(`-${key}`)) return true;
    return byDefault;
  }

  /** 返回新数组，供 @State 整体赋值。 */
  static mark(marks: string[], key: string, collapsed: boolean): string[] {
    const next = marks.filter((mark: string): boolean => mark !== `+${key}` && mark !== `-${key}`);
    next.push(`${collapsed ? '-' : '+'}${key}`);
    return next;
  }
}
