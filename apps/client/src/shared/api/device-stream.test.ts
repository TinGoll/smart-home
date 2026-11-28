import type { DeviceView, DevicesUpdate } from '@smart-home/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchDevices } from './device-stream';

const id = '0x0200000000000001';
const lamp: DeviceView = {
  id, friendlyName: 'lamp', kind: 'light', model: 'Sim Lamp', availability: 'online',
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
  reportedState: { state: 'OFF' }, pendingCommand: null,
};
const lit: DeviceView = { ...lamp, reportedState: { state: 'ON' } };
const fetchSnapshot = vi.fn<typeof fetch>();

class TestSocket extends EventTarget {
  static readonly instances: TestSocket[] = [];
  readonly close = vi.fn(() => { this.dispatchEvent(new Event('close')); });

  constructor() {
    super();
    TestSocket.instances.push(this);
  }

  open(): void {
    this.dispatchEvent(new Event('open'));
  }

  message(update: DevicesUpdate | { type: 'devices.changed'; revision: string }): void {
    const data = JSON.stringify(update);
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchSnapshot.mockReset());
  vi.stubGlobal('WebSocket', TestSocket);
  TestSocket.instances.length = 0;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('merges updates received during the REST request and applies removals', async () => {
  let resolveSnapshot: (response: Response) => void = () => {};
  fetchSnapshot.mockImplementationOnce(() => new Promise((resolve) => { resolveSnapshot = resolve; }));
  const receive = vi.fn<Parameters<typeof watchDevices>[0]>();
  const stop = watchDevices(receive);
  const ws = TestSocket.instances[0];
  ws?.open();
  expect(fetchSnapshot).toHaveBeenCalledWith('/devices', expect.objectContaining({ cache: 'no-store' }));
  ws?.message(change(2, [lamp]));
  ws?.message(change(3, [lit]));
  expect(receive).toHaveBeenLastCalledWith({ status: 'connecting', devices: [] });

  resolveSnapshot(snapshot(2, [lamp]));
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [lit] });
  ws?.message(change(3, [lamp]));
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [lit] });
  ws?.message(change(4, [], [id]));
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [] });
  stop();
  expect(ws?.close).toHaveBeenCalledOnce();
});

it('reloads the snapshot after disconnect and after a revision gap', async () => {
  fetchSnapshot.mockResolvedValueOnce(snapshot(6, [lamp]));
  const receive = vi.fn<Parameters<typeof watchDevices>[0]>();
  const stop = watchDevices(receive);
  const first = TestSocket.instances[0];
  first?.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [lamp] });
  first?.close();
  expect(receive).toHaveBeenLastCalledWith({ status: 'reconnecting', devices: [lamp] });

  fetchSnapshot.mockResolvedValueOnce(snapshot(1, [lit]));
  await vi.advanceTimersByTimeAsync(500);
  const second = TestSocket.instances[1];
  second?.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [lit] });

  second?.message(change(3, [lamp]));
  expect(receive).toHaveBeenLastCalledWith({ status: 'reconnecting', devices: [lit] });
  fetchSnapshot.mockResolvedValueOnce(snapshot(4, []));
  await vi.advanceTimersByTimeAsync(500);
  TestSocket.instances[2]?.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [] });
  expect(fetchSnapshot).toHaveBeenCalledTimes(3);
  stop();
});

it('aborts a stalled snapshot and discards data from the superseded socket', async () => {
  let lateReply: (response: Response) => void = () => {};
  fetchSnapshot.mockImplementationOnce(() => new Promise((resolve) => { lateReply = resolve; }));
  const receive = vi.fn<Parameters<typeof watchDevices>[0]>();
  const stop = watchDevices(receive);
  const first = TestSocket.instances[0];
  first?.open();
  const signal = fetchSnapshot.mock.calls[0]?.[1]?.signal;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(signal?.aborted).toBe(true);
  expect(receive).toHaveBeenLastCalledWith({ status: 'reconnecting', devices: [] });
  lateReply(snapshot(5, [lamp]));
  first?.message(change(6, [lit]));
  await vi.advanceTimersByTimeAsync(500);

  fetchSnapshot.mockResolvedValueOnce(snapshot(7, [lit]));
  const second = TestSocket.instances[1];
  second?.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenLastCalledWith({ status: 'live', devices: [lit] });
  second?.message({ type: 'devices.changed', revision: '8' });
  expect(receive).toHaveBeenLastCalledWith({ status: 'reconnecting', devices: [lit] });
  stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(TestSocket.instances).toHaveLength(2);
});

function change(revision: number, upserts: DeviceView[], removedIds: string[] = []): DevicesUpdate {
  return { type: 'devices.changed', revision, upserts, removedIds };
}

function snapshot(revision: number, devices: DeviceView[]): Response {
  return Response.json(devices, { headers: { 'X-Devices-Revision': String(revision) } });
}
