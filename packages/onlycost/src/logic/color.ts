/**
 * ============================================================================
 * 饼图配色模块（按名称固定绑定）
 * ============================================================================
 *
 * 核心职责
 *   为饼图（成本构成饼图、利润分布饼图）分配颜色，满足两条规则：
 *   1. 跨图同名同色：同一个名称在任何一张图、任何一天都取到同一个颜色；
 *   2. 图内互不相同：同一张图里不同项目分配到的颜色互相能分辨
 *      （色差过近时自动改用调色板中的其他颜色）。
 *
 * 输入
 *   - assignByName(names: string[], options): ColorAssignment
 *     names     待分配颜色的名称列表（同一张图内的项目）
 *     options   { palette, fixedColors, minDistance } 见下方类型定义
 *   - hexToRgb(hex): Rgb
 *   - colorDistance(a, b): number   两色距离（0~1，越大越容易分辨）
 *   - isDistinguishable(a, b, minDistance): boolean
 *
 * 输出
 *   - assignByName 返回 { colors: Record<name, hex>, order: string[] }
 *     colors[name] 即该名称的最终颜色；order 为分配顺序，便于调试与日志。
 *
 * 分配算法
 *   第一步（固定优先）：名称命中 fixedColors 时直接采用该颜色，
 *     并且该颜色会被登记到「已占用」集合中，后续分配需要避开它。
 *   第二步（按名定位）：把「已占用名称」与「待分配名称」合并后按字典序排序，
 *     用该名称在排序列表中的下标对调色板长度取模，得到基础色位。
 *     —— 这样同一名称永远落在同一色位，与金额排名无关。
 *   第三步（图内避让）：若基础色位与本图已分配的某个颜色色差过近，
 *     沿调色板向后（再向前）依次寻找第一个色差足够的颜色；
 *     全部候选都不合格时，取调色板中与已分配颜色距离最大的那个。
 *
 * 依赖
 *   纯计算模块，不依赖存储与服务端；只依赖 APP_CONFIG 取默认调色板。
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';

/** RGB 三通道取值 */
export interface Rgb {
  /** 红色通道 0~255 */
  r: number;
  /** 绿色通道 0~255 */
  g: number;
  /** 蓝色通道 0~255 */
  b: number;
}

/** 名称到颜色的映射结果 */
export interface ColorAssignment {
  /** 名称 → 颜色 */
  colors: Record<string, string>;
  /** 分配顺序（按名称字典序，含固定色与动态色） */
  order: string[];
}

/** 分配参数 */
export interface ColorAssignOptions {
  /** 调色板（至少 2 个颜色） */
  palette: readonly string[];
  /** 固定名称 → 颜色（优先级最高，且其颜色会被视为已占用） */
  fixedColors: Record<string, string>;
  /** 两色最小可分辨距离，低于该值视为难以分辨，默认见 APP_CONFIG */
  minDistance?: number;
}

/**
 * 把十六进制颜色解析为 RGB
 *
 * @param hex 形如 '#0F766E' / '#0f766e' 的颜色值
 * @returns RGB 三通道；无法解析时返回黑色
 */
export function hexToRgb(hex: string): Rgb {
  const raw = String(hex || '').trim().replace(/^#/, '');
  if (raw.length === 3) {
    // 三位缩写形式 #abc → #aabbcc
    const expanded = raw
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return hexToRgb(expanded);
  }
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
    return { r: 0, g: 0, b: 0 };
  }
  const value = parseInt(raw, 16);
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff
  };
}

/**
 * 计算两个颜色的可分辨距离
 *
 * 采用「加权 RGB 欧氏距离」：人眼对绿色最敏感，因此绿色通道权重最高。
 * 结果归一化到 0~1：0 表示完全相同，1 表示黑白对比。
 *
 * @param a 颜色 A
 * @param b 颜色 B
 * @returns 距离 0~1
 */
export function colorDistance(a: string, b: string): number {
  if (!a || !b) return 0;
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (a.toLowerCase() === b.toLowerCase()) return 0;
  const dr = ca.r - cb.r;
  const dg = ca.g - cb.g;
  const db = ca.b - cb.b;
  const weighted = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
  return Math.min(1, Math.sqrt(weighted) / 255);
}

/**
 * 判断两个颜色是否足够可分辨
 *
 * @param a           颜色 A
 * @param b           颜色 B
 * @param minDistance 最小可分辨距离
 * @returns 是否可分辨
 */
export function isDistinguishable(
  a: string,
  b: string,
  minDistance: number = APP_CONFIG.analysis.chartMinColorDistance
): boolean {
  return colorDistance(a, b) >= minDistance;
}

/**
 * 按名称分配颜色
 *
 * 规则：跨图同名同色 + 图内互不相同。
 *
 * @param names   同一张图内的项目名称列表
 * @param options 分配参数
 * @returns 名称到颜色的映射
 */
export function assignByName(names: string[], options: ColorAssignOptions): ColorAssignment {
  const palette = (options.palette || []).filter((c) => typeof c === 'string' && c.trim());
  const fixed = options.fixedColors || {};
  const minDistance =
    typeof options.minDistance === 'number' ? options.minDistance : APP_CONFIG.analysis.chartMinColorDistance;

  const result: ColorAssignment = { colors: {}, order: [] };
  if (!names.length) return result;

  // 调色板不足两个颜色时无法做图内避让，直接按名定位分配
  if (!palette.length) {
    names.forEach((name) => {
      result.colors[name] = '';
    });
    return result;
  }

  // 归一化名称并去重（保持首次出现顺序用于排序稳定性）
  const unique: string[] = [];
  const seen: Record<string, boolean> = {};
  names.forEach((raw) => {
    const key = String(raw || '').trim();
    if (!key || seen[key]) return;
    seen[key] = true;
    unique.push(key);
  });
  if (!unique.length) return result;

  // 参与字典序定位的名称全集 = 固定色名称 + 本图名称
  // 这样固定色名称会占掉自己的色位，动态名称不会与它们撞位
  const allNames = Object.keys(fixed).concat(unique);
  const sortedNames = allNames
    .filter((n, i) => allNames.indexOf(n) === i)
    .sort();

  // 本图内已占用的颜色（固定色优先登记）
  const usedColors: string[] = [];
  unique.forEach((name) => {
    const key = String(name || '').trim();
    const fixedColor = fixed[key];
    if (fixedColor && Object.prototype.hasOwnProperty.call(fixed, key)) {
      result.colors[key] = fixedColor;
      result.order.push(key);
      usedColors.push(fixedColor);
    }
  });

  // 动态名称：按字典序定位基础色位，再做图内避让
  const dynamic = unique.filter((name) => !(name in result.colors)).sort();
  dynamic.forEach((name) => {
    const baseIndex = sortedNames.indexOf(name);
    const picked = pickColor(palette, baseIndex < 0 ? 0 : baseIndex, usedColors, minDistance);
    result.colors[name] = picked;
    result.order.push(name);
    usedColors.push(picked);
  });

  return result;
}

/**
 * 从调色板中选取一个颜色
 *
 * 优先取基础色位；若与已占用颜色过近，则沿调色板向后 / 向前寻找
 * 第一个色差足够的颜色；全部候选都不合格时取距离最大的那个。
 *
 * @param palette      调色板
 * @param baseIndex    基础色位
 * @param usedColors   本图已占用颜色
 * @param minDistance  最小可分辨距离
 * @returns 选中的颜色
 */
function pickColor(
  palette: readonly string[],
  baseIndex: number,
  usedColors: string[],
  minDistance: number
): string {
  if (!usedColors.length) {
    return palette[((baseIndex % palette.length) + palette.length) % palette.length];
  }

  const size = palette.length;
  const start = ((baseIndex % size) + size) % size;

  // 正向、再反向扫描调色板
  for (let offset = 0; offset < size; offset += 1) {
    const forward = palette[(start + offset) % size];
    if (usedColors.every((used) => isDistinguishable(forward, used, minDistance))) {
      return forward;
    }
  }
  for (let offset = 1; offset < size; offset += 1) {
    const backward = palette[(start - offset + size) % size];
    if (usedColors.every((used) => isDistinguishable(backward, used, minDistance))) {
      return backward;
    }
  }

  // 无合格候选：取与已占用颜色距离最大的那个
  let best = palette[start];
  let bestDistance = -1;
  palette.forEach((candidate) => {
    const min = usedColors.reduce(
      (acc, used) => Math.min(acc, colorDistance(candidate, used)),
      Number.POSITIVE_INFINITY
    );
    if (min > bestDistance) {
      bestDistance = min;
      best = candidate;
    }
  });
  return best;
}

/** 聚合导出对象 */
export const color = {
  assignByName,
  hexToRgb,
  colorDistance,
  isDistinguishable
};

export default color;
