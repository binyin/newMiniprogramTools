import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { Injectable } from '@nestjs/common';

const ALGORITHM = 'aes-256-cbc';
const IV_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * 与客户端 packages/saygoodlight/utils/crypto.js 的 AES-256-CBC 实现互操作。
 * 现状生产已跑通：PKCS#7 padding + UTF-8 明文 + hex 大写密文。
 */
export function encryptForClient(plaintext: string, key: Buffer): { encrypted: string; iv: string } {
  assertKey(key);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { encrypted: ciphertext.toString('hex'), iv: iv.toString('hex') };
}

export function decryptForClient(encryptedHex: string, ivHex: string, key: Buffer): string {
  assertKey(key);
  const iv = Buffer.from(ivHex, 'hex');
  if (iv.length !== IV_LENGTH) {
    throw new Error(`iv 长度非法，期望 ${IV_LENGTH} 字节，实际 ${iv.length}`);
  }
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

export function encryptSecret(plaintext: string, masterKey: Buffer): Buffer {
  assertKey(masterKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function decryptSecret(payload: Buffer, masterKey: Buffer): string {
  assertKey(masterKey);
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, 'utf8');
  const bufferB = Buffer.from(b, 'utf8');
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

function assertKey(key: Buffer): void {
  if (key.length !== KEY_LENGTH) {
    throw new Error(`AES-256 密钥长度非法，期望 ${KEY_LENGTH} 字节，实际 ${key.length}`);
  }
}

/**
 * 加密能力的注入式薄封装。
 *
 * 纯函数是唯一实现，本类只提供 Nest DI 入口（AdminGuard / AuthService 等注入）；
 * 方法体只转调同名纯函数，不引入第二套逻辑。
 */
@Injectable()
export class CryptoService {
  encryptForClient(plaintext: string, key: Buffer): { encrypted: string; iv: string } {
    return encryptForClient(plaintext, key);
  }

  decryptForClient(encryptedHex: string, ivHex: string, key: Buffer): string {
    return decryptForClient(encryptedHex, ivHex, key);
  }

  encryptSecret(plaintext: string, masterKey: Buffer): Buffer {
    return encryptSecret(plaintext, masterKey);
  }

  decryptSecret(payload: Buffer, masterKey: Buffer): string {
    return decryptSecret(payload, masterKey);
  }

  randomToken(bytes?: number): string {
    return randomToken(bytes);
  }

  safeEquals(a: string, b: string): boolean {
    return safeEquals(a, b);
  }
}
