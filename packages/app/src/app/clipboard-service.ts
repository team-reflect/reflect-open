import type { MaybePromise } from '@reflect/utils'
export interface ClipboardService {
  writeText(text: string): MaybePromise<void>
}
