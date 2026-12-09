import { HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import type { EdgeTtsService } from './edge-tts.service.js';
import { TtsController } from './tts.controller.js';

const USER: AuthUser = {
  id: 1,
  appId: 'wx_test_app',
  openid: 'o_test_openid',
  membershipType: 0,
  membershipExpireDate: null,
  dailyQuota: 5,
};

/** 记录 status/setHeader/end 的假响应。 */
function fakeResponse() {
  return {
    status: vi.fn(),
    setHeader: vi.fn(),
    end: vi.fn(),
  };
}

function fakeRequest(): Request {
  return { ip: '1.2.3.4', socket: { remoteAddress: '1.2.3.4' } } as unknown as Request;
}

function build(options: { allowed?: boolean; retryAfter?: number } = {}) {
  const buffer = Buffer.from('mp3');
  const synthesize = vi.fn().mockResolvedValue(buffer);
  const check = vi.fn().mockResolvedValue({
    allowed: options.allowed ?? true,
    retryAfter: options.retryAfter ?? 0,
    remaining: 1,
  });
  const controller = new TtsController(
    { synthesize } as unknown as EdgeTtsService,
    { check } as unknown as RateLimitService,
  );
  return { controller, synthesize, check, buffer };
}

describe('TtsController.edge', () => {
  it('成功 → 200 audio/mpeg，Content-Length 与 body 一致', async () => {
    const { controller, buffer } = build();
    const res = fakeResponse();

    await controller.edge(USER, fakeRequest(), res as unknown as Response, { text: '你好' });

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'audio/mpeg');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Length', 3);
    expect(res.end).toHaveBeenCalledWith(buffer);
  });

  it('限流超限 → HttpException 429 + code=429 + retry_after=30', async () => {
    const { controller } = build({ allowed: false, retryAfter: 30 });
    const res = fakeResponse();

    let caught: unknown;
    try {
      await controller.edge(USER, fakeRequest(), res as unknown as Response, { text: '你好' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    const exception = caught as HttpException;
    expect(exception.getStatus()).toBe(429);
    expect(exception.getResponse()).toMatchObject({ code: 429, retry_after: 30 });
    expect(res.end).not.toHaveBeenCalled();
  });
});
