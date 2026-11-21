import { z } from 'zod'
import { normalizeBrowserUrl } from './url.js'

/** 校验失败必须返回 false；Zod refinement 不会替我们捕获 URL 构造异常。 */
export const BrowserOriginSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine((raw) => {
    try {
      return new URL(normalizeBrowserUrl(raw)).origin === raw
    } catch {
      return false
    }
  }, '必须为精确 HTTP / HTTPS origin')
