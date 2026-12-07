/**
 * ============================================================================
 * 分享与启动路由
 * ============================================================================
 *
 * 核心职责
 *   1. 构造「转发给朋友」与「分享到朋友圈」的分享内容（固定文案、无参数）；
 *   2. 判定当前是否处于朋友圈单页模式（场景值 1154 / 1155）；
 *   3. 依据启动路径与场景值决定启动后是否需要跳转到「选择操作文档」页。
 *
 * 输入
 *   - buildShareContent()        : 无参数
 *   - buildTimelineContent()     : 无参数
 *   - isSinglePageMode(scene?)   : 场景值；缺省时自行读取 wx.getLaunchOptionsSync
 *   - resolveLaunchRoute(options?): 启动选项（path / scene）；缺省时自行读取
 *
 * 输出
 *   - ShareContent     : 转发给好友的分享内容 { title, path?, imageUrl? }
 *   - TimelineContent  : 朋友圈分享内容 { title, imageUrl? }（不支持 path）
 *   - LaunchRoute      : 启动路由决策 { shouldRedirect, redirectPath, reason, ... }
 *
 * 约定
 *   - 分享内容不携带任何业务参数：path 不含 query，对方打开后使用其本机默认数据。
 *   - 启动路径已命中分享落地页时不跳转；单页模式下微信禁止跳页，同样不跳转。
 *   - 任何异常都降级为安全值并记录日志，绝不阻断启动或分享。
 *
 * 依赖
 *   config（文案与路径）、logger（异常日志）
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';
import { logger } from './logger.js';

const log = logger.child('share');

/** 转发给好友的分享内容 */
export interface ShareContent {
  /** 分享标题 */
  title: string;
  /** 分享落地页路径（不含 query） */
  path?: string;
  /** 分享封面图本地或网络路径；未配置时整个键省略 */
  imageUrl?: string;
}

/** 分享到朋友圈的内容（微信不支持自定义 path） */
export interface TimelineContent {
  /** 分享标题 */
  title: string;
  /** 分享封面图本地或网络路径；未配置时整个键省略 */
  imageUrl?: string;
}

/** 启动路由决策原因 */
export type LaunchRouteReason = 'share-entry' | 'single-page-mode' | 'default-entry';

/** 启动路由决策结果 */
export interface LaunchRoute {
  /** 是否需要跳转页面 */
  shouldRedirect: boolean;
  /** 跳转目标路径（带前导斜杠）；shouldRedirect 为 false 时为空串 */
  redirectPath: string;
  /** 决策原因 */
  reason: LaunchRouteReason;
  /** 启动场景值；未取到时为 0 */
  scene: number;
  /** 启动页面路径；未取到时为空串 */
  launchPath: string;
}

/** 朋友圈单页模式的场景值 */
const SINGLE_PAGE_SCENES: readonly number[] = APP_CONFIG.share.singlePageScenes;

/**
 * 归一化页面路径：去前导斜杠并转小写，便于比较
 *
 * @param path 原始路径
 * @returns 归一化后的路径
 */
function normalizePath(path: string): string {
  return String(path || '').replace(/^\/+/, '').toLowerCase();
}

/**
 * 读取微信启动选项（低版本基础库或非微信环境下返回 null）
 *
 * @returns 启动选项对象，或 null
 */
function readLaunchOptions(): Record<string, unknown> | null {
  try {
    const wxApi = (globalThis as { wx?: { getLaunchOptionsSync?: () => unknown } }).wx;
    if (!wxApi || typeof wxApi.getLaunchOptionsSync !== 'function') return null;
    const options = wxApi.getLaunchOptionsSync();
    return (options && typeof options === 'object') ? (options as Record<string, unknown>) : null;
  } catch (e) {
    log.errorFrom(e, { module: 'share.readLaunchOptions' });
    return null;
  }
}

/**
 * 判断当前是否处于朋友圈单页模式
 *
 * 场景值 1154 = 朋友圈内打开单页模式，1155 = 单页模式打开小程序。
 * 取值失败时按「非单页模式」处理，避免误判后跳过必要的启动跳转。
 *
 * @param scene 场景值；缺省或非法时自行读取 wx.getLaunchOptionsSync
 * @returns 是否为单页模式
 */
export function isSinglePageMode(scene?: number): boolean {
  try {
    let value = typeof scene === 'number' && Number.isFinite(scene) ? scene : NaN;
    if (!Number.isFinite(value)) {
      const options = readLaunchOptions();
      const raw = options ? options.scene : undefined;
      value = typeof raw === 'number' ? raw : Number(raw);
    }
    if (!Number.isFinite(value)) return false;
    return SINGLE_PAGE_SCENES.indexOf(value) !== -1;
  } catch (e) {
    log.errorFrom(e, { module: 'share.isSinglePageMode', scene });
    return false;
  }
}

/**
 * 构造「转发给朋友」的分享内容
 *
 * 固定文案、无参数：落地页不带 query，对��打开后使用其本机默认数据。
 *
 * @returns 分享内容
 */
export function buildShareContent(): ShareContent {
  try {
    const cfg = APP_CONFIG.share;
    const content: ShareContent = {
      title: cfg.title,
      path: APP_CONFIG.ui.salePath
    };
    if (cfg.imageUrl) {
      content.imageUrl = cfg.imageUrl;
    }
    return content;
  } catch (e) {
    log.errorFrom(e, { module: 'share.buildShareContent' });
    return { title: APP_CONFIG.share.title, path: APP_CONFIG.ui.salePath };
  }
}

/**
 * 构造「分享到朋友圈」的内容
 *
 * 微信不支持自定义 path，只能附带 query；此处固定不传 query。
 *
 * @returns 朋友圈分享内容
 */
export function buildTimelineContent(): TimelineContent {
  try {
    const cfg = APP_CONFIG.share;
    const content: TimelineContent = { title: cfg.title };
    if (cfg.imageUrl) {
      content.imageUrl = cfg.imageUrl;
    }
    return content;
  } catch (e) {
    log.errorFrom(e, { module: 'share.buildTimelineContent' });
    return { title: APP_CONFIG.share.title };
  }
}

/**
 * 依据启动路径与场景值决定启动后的路由
 *
 * 决策表：
 *   - 单页模式（1154 / 1155）：微信禁止跳页 → 不跳转
 *   - 启动路径已是分享落地页 → 不跳转（直达默认文档）
 *   - 其余 → 跳转到「选择操作文档」页
 *
 * @param options 启动选项 { path, scene }；缺省时自行读取 wx.getLaunchOptionsSync
 * @returns 启动路由决策
 */
export function resolveLaunchRoute(options?: Record<string, unknown>): LaunchRoute {
  try {
    const opts = options && typeof options === 'object'
      ? options
      : (readLaunchOptions() || {});
    const rawPath = opts.path;
    const launchPath = typeof rawPath === 'string' ? rawPath : '';
    const rawScene = opts.scene;
    const scene = typeof rawScene === 'number' && Number.isFinite(rawScene)
      ? rawScene
      : (Number.isFinite(Number(rawScene)) ? Number(rawScene) : 0);

    const route: LaunchRoute = {
      shouldRedirect: false,
      redirectPath: '',
      reason: 'default-entry',
      scene,
      launchPath
    };

    if (isSinglePageMode(scene)) {
      route.reason = 'single-page-mode';
      return route;
    }

    if (normalizePath(launchPath) === normalizePath(APP_CONFIG.ui.salePath)) {
      route.reason = 'share-entry';
      return route;
    }

    route.shouldRedirect = true;
    route.redirectPath = APP_CONFIG.app.documentPickerPath;
    return route;
  } catch (e) {
    log.errorFrom(e, { module: 'share.resolveLaunchRoute' });
    return {
      shouldRedirect: true,
      redirectPath: APP_CONFIG.app.documentPickerPath,
      reason: 'default-entry',
      scene: 0,
      launchPath: ''
    };
  }
}

export const share = {
  buildShareContent,
  buildTimelineContent,
  isSinglePageMode,
  resolveLaunchRoute
};
