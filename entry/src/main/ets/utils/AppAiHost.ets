import { ReaderCacheCoordinator } from '../core/book/ReaderCacheCoordinator';
import { worker } from '@kit.ArkTS';
import { AiHost, AiRuntime } from '@legado/aiengine';
import { digestHashHex } from '@legado/sourceengine';
import { AiAccessPolicy } from '../account/AiAccessPolicy';
import { ReaderCacheBudget } from '../core/book/ReaderCacheBudget';
import { ReaderComicImageExport } from '../core/reader/ReaderComicImageExport';
import { ReaderImageMarker } from '../core/book/ReaderImageMarker';
import { ReaderImageResults } from '../core/book/ReaderImageResults';
import { ComicColorModelDownload } from '../account/ComicColorModelDownload';

/** The app retains membership, network/image source and cache policy. */
export class AppAiHost implements AiHost {
  static hasExternalTranslationProvider: (() => boolean) | null = null;
  static install(): void { AiRuntime.install(new AppAiHost()); }
  isAllowed(feature: string): boolean {
    if (feature === 'super-resolution' && AppStorage.get<boolean>('aiSuperResManagerEnabled') === false) {
      return false;
    }
    if (feature === 'colorization' && AppStorage.get<boolean>('aiColorManagerEnabled') === false) {
      return false;
    }
    if (feature === 'translation') {
      if (AppAiHost.hasExternalTranslationProvider && AppAiHost.hasExternalTranslationProvider()) {
        return true;
      }
      if (AppStorage.get<boolean>('aiTranslateManagerEnabled') === false) {
        return false;
      }
    }
    return AiAccessPolicy.isAllowed(feature);
  }
  cacheDir(): string { return AppStorage.get<string>('appCacheDir') || ''; }
  downloadImage(source: string): Promise<Uint8Array> { return ReaderComicImageExport.downloadImage(source); }
  downloadColorModel(file: string, destination: string, bytes: number, active: () => boolean,
    progress: (received: number) => void): Promise<void> {
    return ComicColorModelDownload.download(file, destination, bytes, active, progress);
  }
  digestHashHex(algorithm: string, value: string): string { return digestHashHex(algorithm, value); }
  retainComicFile(path: string): () => void { return ReaderCacheCoordinator.retainFile(path); }
  touchComicFile(path: string): void { ReaderCacheBudget.touchComicFile(path); }
  noteComicWrite(path?: string): void { ReaderCacheBudget.noteComicWrite(path); }
  resolveImageSource(marker: string): string {
    const value = ReaderImageMarker.parse(marker).source;
    const pending = ReaderImageMarker.pendingRaw(value);
    const source = pending ? ReaderImageResults.current(pending) : value;
    return ReaderImageMarker.failureReason(source) ? '' : source;
  }
  createColorWorker(): worker.ThreadWorker {
    return new worker.ThreadWorker('../workers/ComicColorWorker.ets', { name: 'ComicColor' });
  }
}
