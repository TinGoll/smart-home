import { Server, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { WebSocket, WebSocketServer } from 'ws';
import { DevicesService } from './devices.service';

const maxClients = 32;
const maxBufferedBytes = 256 * 1024;

@Injectable()
export class DevicesSocket implements OnApplicationBootstrap, OnModuleDestroy {
  private close?: () => Promise<void>;

  constructor(private readonly http: HttpAdapterHost, private readonly devices: DevicesService) {}

  onApplicationBootstrap(): void {
    const httpServer: unknown = this.http.httpAdapter?.getHttpServer();
    if (!(httpServer instanceof Server)) return;

    const server = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
    const awaitingPong = new WeakSet<WebSocket>();
    const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (request.url !== '/devices/events') return rejectUpgrade(socket, '404 Not Found');
      if (request.headers.origin !== undefined && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(request.headers.origin)) {
        return rejectUpgrade(socket, '403 Forbidden');
      }
      if (server.clients.size >= maxClients) return rejectUpgrade(socket, '503 Service Unavailable');

      server.handleUpgrade(request, socket, head, (client) => {
        client.on('error', () => client.terminate());
        client.on('pong', () => { awaitingPong.delete(client); });
        client.on('message', () => client.close(1008, 'Read-only stream'));
      });
    };
    httpServer.on('upgrade', upgrade);

    const unsubscribe = this.devices.onChange((update) => {
      if (server.clients.size === 0) return;
      const payload = JSON.stringify(update);
      const bytes = Buffer.byteLength(payload);
      for (const client of server.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        if (client.bufferedAmount + bytes > maxBufferedBytes) {
          client.terminate();
          continue;
        }
        client.send(payload, (error) => { if (error) client.terminate(); });
      }
    });

    const heartbeat = setInterval(() => {
      for (const client of server.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        if (awaitingPong.has(client)) client.terminate();
        else {
          awaitingPong.add(client);
          client.ping();
        }
      }
    }, 30_000);
    heartbeat.unref();

    this.close = async () => {
      clearInterval(heartbeat);
      httpServer.off('upgrade', upgrade);
      unsubscribe();
      for (const client of server.clients) client.close(1001, 'Server shutting down');
      const forced = setTimeout(() => {
        for (const client of server.clients) client.terminate();
      }, 250);
      try {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      } finally {
        clearTimeout(forced);
      }
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.close?.();
  }
}

function rejectUpgrade(socket: Duplex, status: string): void {
  socket.on('error', () => socket.destroy());
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
