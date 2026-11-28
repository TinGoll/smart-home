import 'reflect-metadata';
import { expect, it, jest } from '@jest/globals';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';

it('serves the health response over HTTP without waiting for MQTT', async () => {
  using connect = jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  using end = jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const response = await fetch(new URL('/health', await app.getUrl()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(database).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
  expect(end).toHaveBeenCalledWith(true);
});
