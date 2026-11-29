import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { readQuickControlOrigin, readServerPort } from './config';

const logger = new ConsoleLogger({ json: true });

async function bootstrap() {
  const port = readServerPort(process.env.SERVER_PORT);
  readQuickControlOrigin(process.env.QUICK_CONTROL_ORIGIN);
  const app = await NestFactory.create(AppModule, { logger, abortOnError: false });
  try {
    app.enableShutdownHooks();
    await app.listen(port, '127.0.0.1');
  } catch (error) {
    await app.close();
    throw error;
  }
}

bootstrap().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : 'Server startup failed');
  process.exitCode = 1;
});
