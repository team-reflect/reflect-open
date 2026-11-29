import type { ReactElement, ReactNode } from 'react'

export function MobileTopBarScrollableRow({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="w-full overflow-hidden">
      <div className="scroll-fade-x scrollbar-none overflow-x-auto px-4">{children}</div>
    </div>
  )
}
