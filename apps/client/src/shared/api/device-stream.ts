import type { DevicesUpdate, DeviceView } from '@smart-home/shared';
import { getDevicesSnapshot, readDevicesUpdate } from './device-payload';

export interface DeviceStreamState {
  status: 'connecting' | 'live' | 'reconnecting';
  devices: readonly DeviceView[];
}

const initialRetryMs = 500;
const maxRetryMs = 5_000;
const maxBufferedUpdates = 64;

export function watchDevices(receive: (state: DeviceStreamState) => void): () => void {
  const endpoint = new URL('/devices/events', window.location.href);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  let devices: DeviceView[] = [];
  let cancelSession: (() => void) | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = initialRetryMs;
  let stopped = false;

  function connect(): void {
    const socket = new WebSocket(endpoint);
    const abort = new AbortController();
    const buffered: DevicesUpdate[] = [];
    const current = new Map<string, DeviceView>();
    let revision: number | undefined;
    let active = true;
    const timeout = setTimeout(reconnect, 5_000);
    cancelSession = close;

    function close(): void {
      active = false;
      clearTimeout(timeout);
      abort.abort();
      buffered.length = 0;
      socket.close();
    }

    function reconnect(): void {
      if (!active || stopped) return;
      close();
      receive({ status: 'reconnecting', devices });
      if (stopped) return;
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, maxRetryMs);
    }

    function apply(update: DevicesUpdate): void {
      if (revision === undefined || update.revision <= revision) return;
      if (update.revision !== revision + 1) throw new Error('Device revision gap');
      for (const id of update.removedIds) current.delete(id);
      for (const device of update.upserts) current.set(device.id, device);
      revision = update.revision;
    }

    function showDevices(): void {
      devices = Array.from(current.values());
      receive({ status: 'live', devices });
    }

    socket.addEventListener('open', () => {
      if (!active) return;
      void getDevicesSnapshot(abort.signal).then((snapshot) => {
        if (!active) return;
        revision = snapshot.revision;
        for (const device of snapshot.devices) current.set(device.id, device);
        for (const update of buffered) apply(update);
        buffered.length = 0;
        clearTimeout(timeout);
        retryMs = initialRetryMs;
        showDevices();
      }).catch(reconnect);
    });

    socket.addEventListener('message', (message) => {
      if (!active) return;
      try {
        const update = readDevicesUpdate(message.data);
        if (revision === undefined) {
          if (buffered.length >= maxBufferedUpdates) reconnect();
          else buffered.push(update);
          return;
        }
        if (update.revision <= revision) return;
        apply(update);
        showDevices();
      } catch {
        reconnect();
      }
    });
    socket.addEventListener('error', reconnect);
    socket.addEventListener('close', reconnect);
  }

  receive({ status: 'connecting', devices });
  connect();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    cancelSession?.();
  };
}
