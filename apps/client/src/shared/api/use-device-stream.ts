import { useEffect, useState } from 'react';
import { watchDevices, type DeviceStreamState } from './device-stream';

export function useDeviceStream(): DeviceStreamState {
  const [stream, setStream] = useState<DeviceStreamState>({ status: 'connecting', devices: [] });
  useEffect(() => watchDevices(setStream), []);
  return stream;
}
