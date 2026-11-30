export interface NativeMp4CencDecryptResult {
  decrypted: boolean;
  trackCount: number;
  sampleCount: number;
}

/**
 * 在原生后台工作线程中按滑动窗口原位解密 CENC（AES-128-CTR）加密的 MP4 / fMP4 文件。
 * 未加密文件直接返回 decrypted=false 且不改写磁盘；绝不阻塞调用线程。
 */
export const decryptFile: (path: string, keyHex: string) => Promise<NativeMp4CencDecryptResult>;
