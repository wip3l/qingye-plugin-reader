import mp4Cenc from 'libmp4_cenc.so';
import { Mp4CencDecryptResult } from '../book/Mp4CencDecryptor';

/**
 * 后台原生线程原位解密 CENC MP4/M4A 文件：
 * 由 libmp4_cenc.so 通过 NAPI 异步工作队列在原生线程按 1 MiB 滑动窗口执行 C++ AES-128-CTR 解密，
 * 避免主线程卡死（THREAD_BLOCK_6S）与大视频整文件读入 ArkTS 堆内存，也绝不退回主线程同步解密。
 */
export class Mp4CencDecryptTask {
  static async decryptFile(filePath: string, keyHex: string): Promise<Mp4CencDecryptResult> {
    if (!filePath || !filePath.startsWith('/')) {
      throw new Error('待解密媒体路径无效');
    }
    const res = await mp4Cenc.decryptFile(filePath, keyHex);
    return {
      decrypted: Boolean(res.decrypted),
      trackCount: Number(res.trackCount || 0),
      sampleCount: Number(res.sampleCount || 0)
    };
  }
}
