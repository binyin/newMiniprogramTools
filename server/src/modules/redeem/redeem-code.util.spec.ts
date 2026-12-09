import { describe, expect, it } from 'vitest';
import {
  CODE_CHARS,
  CODE_LENGTH,
  TYPE_DAYS,
  computeCheckDigit,
  generateCode,
  generateInstanceId,
  verifyCheckDigit,
} from './redeem-code.util.js';

describe('redeem-code.util 校验位', () => {
  it('生成的码自校验通过', () => {
    expect(verifyCheckDigit(generateCode('A1'))).toBe(true);
  });

  it('改动任意一位后校验失败', () => {
    const code = generateCode('B7');
    for (let i = 0; i < code.length; i++) {
      const original = code[i];
      const replacement = CODE_CHARS[(CODE_CHARS.indexOf(original) + 1) % CODE_CHARS.length];
      const mutated = `${code.slice(0, i)}${replacement}${code.slice(i + 1)}`;
      expect(verifyCheckDigit(mutated)).toBe(false);
    }
  });

  it('长度不是 12 → 校验失败', () => {
    expect(verifyCheckDigit('A1')).toBe(false);
    expect(verifyCheckDigit(`${generateCode('A1')}X`)).toBe(false);
  });

  it('非法字符（0/1/I/O）→ 校验失败', () => {
    const code = generateCode('A1');
    expect(verifyCheckDigit(`${code.slice(0, 5)}0${code.slice(6)}`)).toBe(false);
    expect(verifyCheckDigit(`${code.slice(0, 5)}I${code.slice(6)}`)).toBe(false);
    expect(verifyCheckDigit(`${code.slice(0, 5)}O${code.slice(6)}`)).toBe(false);
  });

  it('实例 ID 不是「字母 + 1-9」→ 校验失败', () => {
    const code = generateCode('A1');
    expect(verifyCheckDigit(`A0${code.slice(2)}`)).toBe(false);
    expect(verifyCheckDigit(`11${code.slice(2)}`)).toBe(false);
  });

  it('computeCheckDigit 结果为 2 位数字，不足两位补零', () => {
    const check = computeCheckDigit('2222222222');
    expect(check).toBe('00');
    expect(check).toHaveLength(2);
    expect(check).toMatch(/^\d{2}$/);
  });

  it('computeCheckDigit 与 verifyCheckDigit 口径一致', () => {
    const code = generateCode('C3');
    expect(computeCheckDigit(code.slice(0, 10))).toBe(code.slice(10));
  });
});

describe('redeem-code.util 码生成', () => {
  it('长度为 12，主体 8 位全部来自 CODE_CHARS', () => {
    const code = generateCode('A1');
    expect(code).toHaveLength(CODE_LENGTH);
    expect(code.startsWith('A1')).toBe(true);
    const body = code.slice(2, 10);
    expect(body).toHaveLength(8);
    for (const char of body) expect(CODE_CHARS).toContain(char);
  });

  it('CODE_CHARS 不含易混淆字符 0/1/I/O', () => {
    expect(CODE_CHARS).not.toContain('0');
    expect(CODE_CHARS).not.toContain('1');
    expect(CODE_CHARS).not.toContain('I');
    expect(CODE_CHARS).not.toContain('O');
  });

  it('注入确定性随机源时生成稳定结果', () => {
    expect(generateCode('A1', () => 0)).toBe('A122222222' + computeCheckDigit('A122222222'));
  });

  it('generateInstanceId 长度为 2，第二位是 1-9', () => {
    for (const value of [0, 0.25, 0.5, 0.75, 0.999]) {
      const instanceId = generateInstanceId(() => value);
      expect(instanceId).toHaveLength(2);
      expect(instanceId[0]).toMatch(/[A-Z]/);
      expect(instanceId[1]).toMatch(/[1-9]/);
    }
  });

  it('generateInstanceId 覆盖 26 字母 × 9 数字 = 234 种组合', () => {
    expect(generateInstanceId(() => 0)).toBe('A1');
    expect(generateInstanceId(() => 0.999999)).toBe('Z9');
  });

  it('TYPE_DAYS 为 30/90/365', () => {
    expect(TYPE_DAYS.MONTH).toBe(30);
    expect(TYPE_DAYS.QUARTER).toBe(90);
    expect(TYPE_DAYS.YEAR).toBe(365);
  });
});
