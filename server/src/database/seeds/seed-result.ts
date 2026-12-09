/** 种子执行结果：inserted 为新增条数，skipped 为已存在而跳过的条数。 */
export interface SeedResult {
  inserted: number;
  skipped: number;
}
