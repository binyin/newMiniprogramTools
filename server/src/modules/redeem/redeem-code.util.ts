import { randomBytes } from 'node:crypto';
import type { RedeemCodeType } from './entities/redeem-code.entity.js';

/** 兑换码总长度：2 位实例 ID + 8 位主体 + 2 位校验位。 */
export const CODE_LENGTH = 12;

/** 主体字符集：剔除易混淆的 0/1/I/O，共 30 个字符。 */
export const CODE_CHARS = '2346789ABCDEFGHJKLMNPQRTUVWXYZ';

/** 实例 ID 字母表：A-Z（含 I/O，与现状 generateCodes 一致）。 */
export const INSTANCE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 实例 ID 数字表：1-9（不用 0，避免与字母 O 混淆）。 */
export const INSTANCE_DIGITS = '123456789';

/** 实例 ID 组合数：26 字母 × 9 数字 = 234。 */
export const INSTANCE_ID_COUNT = INSTANCE_LETTERS.length * INSTANCE_DIGITS.length;

/** 主体长度（不含实例 ID 与校验位）。 */
const PAYLOAD_LENGTH = 8;

/** 参与校验位计算的字符数：2 位实例 ID + 8 位主体。 */
const CHECK_INPUT_LENGTH = 10;

/** 各类兑换码对应的会员天数（现状 generateCodes 口径）。 */
export const TYPE_DAYS: Record<RedeemCodeType, number> = {
  MONTH: 30,
  QUARTER: 90,
  YEAR: 365,
};

/** 默认随机源：crypto.randomBytes 派生的 [0,1) 浮点。 */
function defaultRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 2 ** 32;
}

/**
 * 计算校验位：前 10 位 charCode 求和 % 100，补零到 2 位。
 *
 * 与现状云函数 `calculateCheckDigit(instanceId, payload)` 完全一致，
 * 保证迁移后新旧码互相可验。
 */
export function computeCheckDigit(codeWithoutCheckDigit: string): string {
  let sum = 0;
  for (let i = 0; i < CHECK_INPUT_LENGTH; i++) {
    const code = codeWithoutCheckDigit.charCodeAt(i);
    if (Number.isNaN(code)) break;
    sum += code;
  }
  return String(sum % 100).padStart(2, '0');
}

/**
 * 校验兑换码：长度 12 + 实例 ID「字母 + 1-9」+ 主体全在字符集 + 校验位一致。
 *
 * 比现状云函数多一层字符集校验（现状只验长度与校验位），
 * 让「格式错误」在入口就能挡掉明显非法输入。
 */
export function verifyCheckDigit(code: string): boolean {
  if (code.length !== CODE_LENGTH) return false;
  const instanceId = code.slice(0, 2);
  const payload = code.slice(2, 2 + PAYLOAD_LENGTH);
  const provided = code.slice(2 + PAYLOAD_LENGTH);
  if (!INSTANCE_LETTERS.includes(instanceId[0])) return false;
  if (!INSTANCE_DIGITS.includes(instanceId[1])) return false;
  for (const char of payload) {
    if (!CODE_CHARS.includes(char)) return false;
  }
  if (!/^\d{2}$/.test(provided)) return false;
  return computeCheckDigit(code) === provided;
}

/**
 * 生成兑换码：2 位实例 ID + 8 位随机主体 + 2 位校验位。
 *
 * `random` 可注入，便于测试使用确定性随机源；缺省用 crypto.randomBytes。
 */
export function generateCode(
  instanceId: string,
  random: () => number = defaultRandom,
): string {
  if (instanceId.length !== 2) throw new Error('实例 ID 必须是 2 位');
  if (!INSTANCE_LETTERS.includes(instanceId[0])) throw new Error('实例 ID 首位必须是字母');
  if (!INSTANCE_DIGITS.includes(instanceId[1])) throw new Error('实例 ID 第二位必须是 1-9');
  let payload = '';
  for (let i = 0; i < PAYLOAD_LENGTH; i++) {
    payload += CODE_CHARS[Math.floor(random() * CODE_CHARS.length)];
  }
  const body = instanceId + payload;
  return body + computeCheckDigit(body);
}

/**
 * 生成实例 ID：字母 × 1-9，共 234 种组合。
 *
 * `random` 可注入；缺省用 crypto.randomBytes。
 */
export function generateInstanceId(random: () => number = defaultRandom): string {
  const index = Math.floor(random() * INSTANCE_ID_COUNT);
  const letter = INSTANCE_LETTERS[Math.floor(index / INSTANCE_DIGITS.length)];
  const digit = INSTANCE_DIGITS[index % INSTANCE_DIGITS.length];
  return `${letter}${digit}`;
}

/** 一批兑换码（同一批次共用同一实例 ID）。 */
export interface CodeBatch {
  /** 批次号 `batch_{ts}_{hex4}`。 */
  batchId: string;
  /** 本批共用的实例 ID。 */
  instanceId: string;
  /** 码列表。 */
  codes: string[];
}

/** 生成批次号：`batch_{时间戳}_{4 字节 hex}`（与现状 generateCodes 一致）。 */
export function generateBatchId(now: number = Date.now()): string {
  return `batch_${now}_${randomBytes(4).toString('hex')}`;
}

/**
 * 生成一批兑换码：同一批次共用同一实例 ID，批次内不重复。
 *
 * 与现状 generateCodes 的 `handleGenerate` 口径一致（同一 instanceId + 批次号）。
 */
export function buildCodeBatch(
  count: number,
  batchId: string = generateBatchId(),
  random: () => number = defaultRandom,
): CodeBatch {
  const instanceId = generateInstanceId(random);
  const codes: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    let code = generateCode(instanceId, random);
    let attempts = 0;
    while (seen.has(code) && attempts < 10) {
      code = generateCode(instanceId, random);
      attempts++;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  return { batchId, instanceId, codes };
}
