/**
 * ============================================================================
 * 服务端接口适配层（预留）
 * ============================================================================
 *
 * 核心职责
 *   统一封装数据出入口。当前阶段后端未就绪，所有请求本地回退到 Storage，
 *   保证「可启动即可」；后端就绪后仅需将配置中的 useRemote 置为 true，
 *   页面代码无需改动。
 *
 * 输入
 *   - fetchStore()                        : 无
 *   - saveStore(data)                     : 全量店铺数据
 *   - uploadDailyRecord(record)           : 每日账单
 *   - fetchDailyRecords(params?)          : 查询参数
 *   - request(path, options?)             : 路径、方法、请求体
 *
 * 输出
 *   导出 `api` 对象，全部方法返回 Promise：
 *   - fetchStore()          拉取全量店铺数据（远程模式会写入本地缓存）
 *   - saveStore(data)       保存全量店铺数据
 *   - uploadDailyRecord(r)  上传单日账单
 *   - fetchDailyRecords(p)  拉取历史账单列表
 *   - request(path, opts)   通用请求封装（对外暴露，便于复用）
 *   - BASE_URL / USE_REMOTE / TIMEOUT / ENDPOINTS : 当前配置快照
 *
 * 错误处理
 *   所有方法失败时 reject 一个 AppError，携带错误码与上下文。
 *   页面层必须以 `.catch()` 兜底，后端未就绪时不得阻塞渲染。
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';
import { logger } from './logger.js';
import { ErrorCode, createAppError } from './errors.js';
import { store } from './storage.js';
import type { DailyRecord, StoreData } from '../types/index.js';

const log = logger.child('api');

/** 服务端基地址 */
export const BASE_URL = APP_CONFIG.network.baseUrl;
/** 是否启用远程请求 */
export const USE_REMOTE = APP_CONFIG.network.useRemote;
/** 请求超时（毫秒） */
export const TIMEOUT = APP_CONFIG.network.timeout;
/** 服务端 REST 路径 */
export const ENDPOINTS = APP_CONFIG.network.endpoints;

/** 通用请求选项 */
export interface RequestOptions {
  /** HTTP 方法，默认 GET */
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** 请求体 */
  data?: unknown;
}

/**
 * 通用请求封装
 * @param path    接口路径
 * @param options 方法与请求体
 * @returns 服务端响应体
 */
export function request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', data = {} } = options;

  if (!BASE_URL) {
    const err = createAppError(ErrorCode.NoBaseUrl, '服务端地址未配置', { path, method });
    log.errorFrom(err, { path, method });
    return Promise.reject(err);
  }

  return new Promise<T>((resolve, reject) => {
    try {
      wx.request({
        url: BASE_URL + path,
        method,
        data,
        timeout: TIMEOUT,
        header: { 'content-type': 'application/json' },
        success(res) {
          const status = res.statusCode;
          if (status >= 200 && status < 300) {
            log.info('请求成功', { path, method, status });
            resolve((res.data as unknown) as T);
          } else {
            const message = extractMessage(res.data);
            const err = createAppError(ErrorCode.HttpError, message, { path, method, status });
            log.errorFrom(err, { path, method, status });
            reject(err);
          }
        },
        fail(e) {
          const err = createAppError(
            ErrorCode.NetworkError,
            e && e.errMsg ? e.errMsg : '网络异常',
            { path, method },
            e
          );
          log.errorFrom(err, { path, method });
          reject(err);
        }
      });
    } catch (e) {
      const err = createAppError(ErrorCode.NetworkError, '请求发起失败', { path, method }, e);
      log.errorFrom(err, { path, method });
      reject(err);
    }
  });
}

/** 远程响应体：支持 { data: ... } 包裹或直接返回 */
function unwrap<T>(res: unknown): T {
  if (res && typeof res === 'object' && 'data' in (res as Record<string, unknown>)) {
    return (res as { data: T }).data;
  }
  return res as T;
}

/** 从错误响应体中提取可读文案，避免把非字符串内容塞进错误消息 */
function extractMessage(payload: unknown): string {
  const fallback = '服务端请求失败';
  if (!payload || typeof payload !== 'object') return fallback;
  const candidate = (payload as { message?: unknown }).message;
  return typeof candidate === 'string' && candidate ? candidate : fallback;
}

/**
 * 拉取全量店铺数据
 * 远程模式会写入本地 Storage 形成离线缓存
 * @returns 全量店铺数据
 */
export function fetchStore(): Promise<StoreData> {
  if (USE_REMOTE) {
    return request<unknown>(ENDPOINTS.store)
      .then((res) => {
        const data = unwrap<StoreData>(res);
        try {
          store.set(data);
        } catch (e) {
          log.errorFrom(e, { module: 'api.fetchStore.cache' });
        }
        return store.get();
      })
      .catch((e) => {
        log.errorFrom(e, { module: 'api.fetchStore' });
        return store.get();
      });
  }
  return Promise.resolve(store.get());
}

/**
 * 保存全量店铺数据
 * @param data 待保存数据
 * @returns 保存后的数据
 */
export function saveStore(data: StoreData): Promise<StoreData> {
  if (USE_REMOTE) {
    return request<unknown>(ENDPOINTS.store, { method: 'PUT', data })
      .then(() => data)
      .catch((e) => {
        log.errorFrom(e, { module: 'api.saveStore' });
        return data;
      });
  }
  try {
    return Promise.resolve(store.set(data));
  } catch (e) {
    log.errorFrom(e, { module: 'api.saveStore.local' });
    return Promise.reject(e);
  }
}

/**
 * 上传单日账单
 * @param record 账单记录
 * @returns 记录本身（远程模式为服务端响应）
 */
export function uploadDailyRecord(record: DailyRecord): Promise<unknown> {
  if (USE_REMOTE) {
    return request<unknown>(ENDPOINTS.dailyRecords, { method: 'POST', data: record })
      .then((res) => unwrap(res))
      .catch((e) => {
        log.errorFrom(e, { module: 'api.uploadDailyRecord', recordId: record.id });
        return record;
      });
  }
  return Promise.resolve(record);
}

/**
 * 拉取历史账单列表
 * @param params 查询参数
 * @returns 账单列表
 */
export function fetchDailyRecords(params: Record<string, unknown> = {}): Promise<DailyRecord[]> {
  if (USE_REMOTE) {
    return request<unknown>(ENDPOINTS.dailyRecords, { data: params })
      .then((res) => {
        const list = unwrap<DailyRecord[]>(res) || [];
        try {
          store.update((d) => {
            d.history = list;
            return d;
          });
        } catch (e) {
          log.errorFrom(e, { module: 'api.fetchDailyRecords.cache' });
        }
        return list;
      })
      .catch((e) => {
        log.errorFrom(e, { module: 'api.fetchDailyRecords' });
        return store.get().history || [];
      });
  }
  return Promise.resolve(store.get().history || []);
}

export const api = {
  BASE_URL,
  USE_REMOTE,
  TIMEOUT,
  ENDPOINTS,
  request,
  fetchStore,
  saveStore,
  uploadDailyRecord,
  fetchDailyRecords
};

export default api;
