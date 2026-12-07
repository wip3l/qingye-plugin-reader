import { util } from '@kit.ArkTS';

/**
 * 面板 RPC 线路格式的宿主侧辅助（PluginSandboxWebView 用）。
 *
 * 二进制载荷不进 JSON：JSON 头里写 bytesFollow（字节数），二进制作为 ArrayBuffer 紧随其后在同一端口发送。
 */

export interface PackedBatchReply {
  metaJson: string;
  bytes: Uint8Array | undefined;
}

export type Base64Decoder = (text: string) => Uint8Array;

const defaultDecoder: Base64Decoder = (text: string): Uint8Array => new util.Base64Helper().decodeSync(text);

/**
 * http.batch 的内核结果把每项二进制以 bytesBase64 放在 JSON 里（JS / Python 运行时共用这个格式）。
 * 回给面板前拼成一整块二进制，各项改记 bytesOffset / bytesLength，面板按偏移切出，不再在页面里 atob 大字符串。
 */
export function packBatchBinaries(metaJson: string, decode: Base64Decoder = defaultDecoder): PackedBatchReply {
  const unchanged: PackedBatchReply = { metaJson, bytes: undefined };
  if (!metaJson.includes('"bytesBase64"')) return unchanged;
  let items: unknown;
  try {
    items = JSON.parse(metaJson);
  } catch (_) {
    return unchanged;
  }
  if (!Array.isArray(items)) return unchanged;
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const b64 = entry['bytesBase64'];
    if (typeof b64 !== 'string') continue;
    delete entry['bytesBase64'];
    if (!b64) continue;
    const bytes = decode(b64);
    entry['bytesOffset'] = total;
    entry['bytesLength'] = bytes.byteLength;
    parts.push(bytes);
    total += bytes.byteLength;
  }
  if (total === 0) return { metaJson: JSON.stringify(items), bytes: undefined };
  const all = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.byteLength;
  }
  return { metaJson: JSON.stringify(items), bytes: all };
}
