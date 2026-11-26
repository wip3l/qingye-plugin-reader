// 应用侧 Cookie 读写的统一出口：直接用书源内核的 CookieStore（ArkWeb Cookie 库）。
import { CookieStore, SourceCookieJar } from '@legado/sourceengine';

/** 应用代码读写 Cookie 用它，不直接调 CookieStore 的静态方法。 */
export const AppCookies: SourceCookieJar = CookieStore;
