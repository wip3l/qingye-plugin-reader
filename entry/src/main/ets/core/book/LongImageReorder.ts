import { image } from '@kit.ImageKit';
import { NativeImageTransform } from '@legado/sourceengine';

/**
 * 长条漫的条带重排。书源内核的 reorderStrips 把整图读进缓冲区再写回，限 4 Mi 像素；
 * 更大的图在这里按条带逐块搬到另一张画布，除两张画布外只多占一条的内存，尺寸和画质不变。
 */
export class LongImageReorder {
  static readonly MAX_PIXELS: number = 16 * 1024 * 1024;
  static readonly MAX_SIDE: number = 16384;
  private static readonly MAX_BYTES: number = 20 * 1024 * 1024;
  /** WebP 格式本身的边长上限，再长只能用 JPEG。 */
  private static readonly MAX_WEBP_SIDE: number = 16383;

  /** 这张图是否超出书源内核的像素上限；读不出尺寸时交给原来的实现报错。 */
  static async needed(input: Uint8Array): Promise<boolean> {
    const source = image.createImageSource(LongImageReorder.bufferOf(input));
    if (!source) return false;
    try {
      const size = (await source.getImageInfo()).size;
      return size.width * size.height > NativeImageTransform.MAX_PIXELS;
    } catch (_) {
      return false;
    } finally {
      await source.release();
    }
  }

  static async reorder(input: Uint8Array, json: string): Promise<Uint8Array> {
    const options = NativeImageTransform.options(json);
    const source = image.createImageSource(LongImageReorder.bufferOf(input));
    let from: image.PixelMap | null = null;
    let to: image.PixelMap | null = null;
    try {
      const size = (await source.getImageInfo()).size;
      if (size.width <= 0 || size.width > LongImageReorder.MAX_SIDE || size.height <= 0 ||
        size.height > LongImageReorder.MAX_SIDE || size.width * size.height > LongImageReorder.MAX_PIXELS) {
        throw new Error(`图片 ${size.width}×${size.height} 超过 16 Mi 像素或边长 16384 的限制`);
      }
      const ranges = NativeImageTransform.ranges(size.height, options);
      if (await source.getFrameCount() !== 1) throw new Error('不处理动图');
      from = await source.createPixelMap({ desiredPixelFormat: image.PixelMapFormat.RGBA_8888, editable: false });
      to = image.createPixelMapSync({
        size: { width: size.width, height: size.height },
        pixelFormat: image.PixelMapFormat.RGBA_8888,
        alphaType: from.getImageInfoSync().alphaType,
        editable: true
      });
      const stride = size.width * 4;
      for (const range of ranges) {
        const pixels = new ArrayBuffer(stride * range.height);
        await from.readPixels({ pixels: pixels, offset: 0, stride: stride,
          region: { size: { width: size.width, height: range.height }, x: 0, y: range.sourceY } });
        await to.writePixels({ pixels: pixels, offset: 0, stride: stride,
          region: { size: { width: size.width, height: range.height }, x: 0, y: range.targetY } });
      }
      await from.release();
      from = null;
      const oversizeWebp = options.format === 'image/webp' &&
        Math.max(size.width, size.height) > LongImageReorder.MAX_WEBP_SIDE;
      return await LongImageReorder.encode(to, oversizeWebp ? 'image/jpeg' : options.format, options.quality);
    } finally {
      try {
        if (from) await from.release();
        if (to) await to.release();
      } finally {
        await source.release();
      }
    }
  }

  /** 长图存成 PNG 常常超过单张上限，这时改用高质量 JPEG，不让整张图显示失败。 */
  private static async encode(pixels: image.PixelMap, format: string, quality: number): Promise<Uint8Array> {
    const packer = image.createImagePacker();
    try {
      if (format === 'image/png') {
        try {
          const lossless = await packer.packToData(pixels,
            { format: format, quality: 100, bufferSize: LongImageReorder.MAX_BYTES });
          if (lossless.byteLength > 0 && lossless.byteLength <= LongImageReorder.MAX_BYTES) {
            return new Uint8Array(lossless);
          }
        } catch (error) {
          console.warn('长图存成 PNG 失败，改用 JPEG:', (error as Error)?.message);
        }
      }
      const output = await packer.packToData(pixels, {
        format: format === 'image/png' ? 'image/jpeg' : format,
        quality: format === 'image/png' ? 92 : quality,
        bufferSize: LongImageReorder.MAX_BYTES
      });
      if (!output.byteLength || output.byteLength > LongImageReorder.MAX_BYTES) throw new Error('输出超过 20 MiB');
      return new Uint8Array(output);
    } finally {
      await packer.release();
    }
  }

  private static bufferOf(input: Uint8Array): ArrayBuffer {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  }
}
