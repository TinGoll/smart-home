import type { IncomingMessage } from 'node:http';
import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { readQuickControlOrigin } from '../config';

export function allowsLocalOrigin(origin: string | undefined): boolean {
  return origin === undefined || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin);
}

export function allowsQuickControlOrigin(origin: string | undefined): boolean {
  return allowsLocalOrigin(origin) || origin === readQuickControlOrigin(process.env.QUICK_CONTROL_ORIGIN);
}

@Injectable()
export class LocalOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<IncomingMessage>();
    return allowsLocalOrigin(request.headers.origin);
  }
}

@Injectable()
export class QuickControlOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<IncomingMessage>();
    return allowsQuickControlOrigin(request.headers.origin);
  }
}
