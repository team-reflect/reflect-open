import type { ReactElement } from 'react'
import { cn } from '@/lib/utils.ts'

interface NoteOpenErrorProps {
  path: string
  message: string | null
  className?: string
}

export function NoteOpenError({ path, message, className }: NoteOpenErrorProps): ReactElement {
  return (
    <div role="alert" className={cn('px-1 py-2 text-sm text-red-500', className)}>
      Couldn’t open {path}: {message}
    </div>
  )
}
