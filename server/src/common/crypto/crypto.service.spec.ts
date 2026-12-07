import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { decryptForClient, encryptForClient } from './crypto.service.js';

const require = createRequire(import.meta.url);
const clientCrypto = require('../../../../packages/saygoodlight/utils/crypto.js');

const KEY_HEX = '8f8fe237c09d6e1377798265a7c51d4aa5130fa1c36dd9e452015b83a2a60ce7';
const KEY = Buffer.from(KEY_HEX, 'hex');

/**
 * §8.18：AES 加解密往返一致。
 * 客户端是手写实现（packages/saygoodlight/utils/crypto.js），
 * 服务端是 Node crypto.createCipheriv('aes-256-cbc')，
 * 两者必须逐字节互通 —— PKCS#7 padding / UTF-8 编码 / hex 大小写三处都要一致。
 */
describe('服务端加密 <-> 客户端手写 AES-256-CBC 互通', () => {
  const samples = [
    'sk-deepseek-0123456789abcdef0123456789abcdef',
    'sk-siliconflow-ABCdef0123456789',
    'baidu-api-key-with-dashes-and_underscores',
    'a',
    'x'.repeat(16),
    'y'.repeat(17),
  ];

  it('服务端加密 -> 客户端解密，明文逐字节相同', () => {
    for (const plaintext of samples) {
      const { encrypted, iv } = encryptForClient(plaintext, KEY);
      const decrypted = clientCrypto.aes256CbcDecrypt(encrypted, KEY_HEX, iv);
      expect(decrypted, `plaintext=${plaintext}`).toBe(plaintext);
    }
  });

  it('客户端加密 -> 服务端解密，明文逐字节相同', () => {
    for (const plaintext of samples) {
      const ivHex = '0123456789abcdef0123456789abcdef';
      const { encryptedHex } = clientCrypto.aes256CbcEncrypt(plaintext, KEY_HEX, ivHex);
      const decrypted = decryptForClient(encryptedHex, ivHex, KEY);
      expect(decrypted, `plaintext=${plaintext}`).toBe(plaintext);
    }
  });

  it('固定 iv 下服务端与客户端产出完全相同的密文', () => {
    const plaintext = 'sk-deepseek-0123456789abcdef0123456789abcdef';
    const ivHex = '0123456789abcdef0123456789abcdef';
    const { encryptedHex } = clientCrypto.aes256CbcEncrypt(plaintext, KEY_HEX, ivHex);
    const iv = Buffer.from(ivHex, 'hex');
    const cipher = require('node:crypto').createCipheriv('aes-256-cbc', KEY, iv);
    const serverCipher = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]).toString('hex');
    expect(serverCipher).toBe(encryptedHex);
  });

  it('客户端能解出服务端下发的 keyPrefix（只取前 4 位，不泄露完整 key）', () => {
    const plaintext = 'sk-deepseek-0123456789abcdef0123456789abcdef';
    const { encrypted, iv } = encryptForClient(plaintext, KEY);
    const decrypted = clientCrypto.aes256CbcDecrypt(encrypted, KEY_HEX, iv);
    expect(decrypted.slice(0, 4)).toBe(plaintext.slice(0, 4));
    expect(decrypted.length).toBe(plaintext.length);
  });
});
