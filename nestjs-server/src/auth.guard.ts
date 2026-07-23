import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';

const SECRET = 'benchmark-harness-dev-secret';

// Idiomatic NestJS guard: verify Bearer JWT, then check a permission
// claim. Same shape as a typical real-world CanActivate guard —
// jsonwebtoken.verify (HMAC-SHA256) + a permission-array check,
// mirroring the private harness's RBAC check for a fair comparison.
@Injectable()
export class AggregateReadGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const authHeader: string = req.headers['authorization'] || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new ForbiddenException('missing token');
    }
    const token = authHeader.slice('Bearer '.length);
    let payload: any;
    try {
      payload = jwt.verify(token, SECRET);
    } catch {
      throw new ForbiddenException('invalid token');
    }
    if (!payload.permissions || !payload.permissions.includes('aggregate.read')) {
      throw new ForbiddenException('missing permission');
    }
    req.identity = { tenant: payload.tenant, subject: payload.subject };
    return true;
  }
}
