import type { PointerEvent as ReactPointerEvent } from 'react'

interface ResizeHandleProps {
  orientation: 'vertical' | 'horizontal'
  label: string
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export function ResizeHandle({
  orientation,
  label,
  onPointerDown
}: ResizeHandleProps): React.JSX.Element {
  const vertical = orientation === 'vertical'
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      onPointerDown={onPointerDown}
      className={
        vertical
          ? 'group relative z-10 -mx-[2px] w-[5px] shrink-0 cursor-col-resize touch-none select-none'
          : 'group relative z-10 -my-[2px] h-[5px] shrink-0 cursor-row-resize touch-none select-none'
      }
    >
      <div
        className={
          vertical
            ? 'absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200 transition-[width,background-color] group-hover:w-[3px] group-hover:bg-indigo-400 group-active:bg-indigo-500'
            : 'absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-slate-200 transition-[height,background-color] group-hover:h-[3px] group-hover:bg-indigo-400 group-active:bg-indigo-500'
        }
      />
    </div>
  )
}
