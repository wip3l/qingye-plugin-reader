import { connection } from '@kit.NetworkKit';
import { PluginNetworkState } from '@legado/pluginengine';

export type PluginNetworkListener = (state: PluginNetworkState) => void;

/** 默认网络的状态与变化。所有面板共用一个系统监听，没人听时撤掉。 */
export class PluginNetworkWatch {
  /** 切网时系统会连着回调好几次，等它稳定下来再报。 */
  private static readonly SETTLE_MS: number = 400;
  private static listeners: Set<PluginNetworkListener> = new Set<PluginNetworkListener>();
  private static net: connection.NetConnection | null = null;
  private static last: string = '';
  private static timer: number = -1;

  static current(): PluginNetworkState {
    const state: PluginNetworkState = { online: false, type: 'none', metered: false };
    try {
      if (!connection.hasDefaultNetSync()) return state;
      const bearers = connection.getNetCapabilitiesSync(connection.getDefaultNetSync()).bearerTypes || [];
      state.online = true;
      state.type = bearers.includes(connection.NetBearType.BEARER_WIFI) ? 'wifi' :
        bearers.includes(connection.NetBearType.BEARER_ETHERNET) ? 'ethernet' :
          bearers.includes(connection.NetBearType.BEARER_CELLULAR) ? 'cellular' : 'other';
      state.metered = connection.isDefaultNetMeteredSync();
    } catch (error) {
      console.warn('[PluginNetworkWatch] read failed:', error);
    }
    return state;
  }

  static subscribe(listener: PluginNetworkListener): () => void {
    PluginNetworkWatch.listeners.add(listener);
    if (!PluginNetworkWatch.net) PluginNetworkWatch.start();
    return (): void => {
      PluginNetworkWatch.listeners.delete(listener);
      if (PluginNetworkWatch.listeners.size === 0) PluginNetworkWatch.stop();
    };
  }

  private static start(): void {
    PluginNetworkWatch.last = JSON.stringify(PluginNetworkWatch.current());
    try {
      const net = connection.createNetConnection();
      net.on('netCapabilitiesChange', (): void => PluginNetworkWatch.changed());
      net.on('netLost', (): void => PluginNetworkWatch.changed());
      net.on('netUnavailable', (): void => PluginNetworkWatch.changed());
      net.register((): void => {});
      PluginNetworkWatch.net = net;
    } catch (error) {
      console.warn('[PluginNetworkWatch] register failed:', error);
    }
  }

  private static stop(): void {
    if (PluginNetworkWatch.timer >= 0) clearTimeout(PluginNetworkWatch.timer);
    PluginNetworkWatch.timer = -1;
    const net = PluginNetworkWatch.net;
    PluginNetworkWatch.net = null;
    try {
      net?.unregister((): void => {});
    } catch (_) {
    }
  }

  private static changed(): void {
    if (PluginNetworkWatch.timer >= 0) clearTimeout(PluginNetworkWatch.timer);
    PluginNetworkWatch.timer = setTimeout((): void => {
      PluginNetworkWatch.timer = -1;
      const state = PluginNetworkWatch.current();
      const key = JSON.stringify(state);
      if (key === PluginNetworkWatch.last) return;
      PluginNetworkWatch.last = key;
      for (const listener of Array.from(PluginNetworkWatch.listeners)) listener(state);
    }, PluginNetworkWatch.SETTLE_MS);
  }
}
