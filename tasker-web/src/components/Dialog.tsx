import { useLayoutEffect, useRef, type ReactNode } from 'react'

export function Dialog({
  label,
  children,
  onClose,
  wide = false,
}: {
  label: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.open) dialog.showModal()
    const focus = dialog.querySelector<HTMLElement>('[data-initial-focus]')
    focus?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  return (
    <dialog
      aria-label={label}
      ref={ref}
      className={'modal-panel native-dialog' + (wide ? ' modal-panel--wide' : '')}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && event.detail > 0) {
          const b = event.currentTarget.getBoundingClientRect()
          if (
            b.width > 0 &&
            b.height > 0 &&
            (event.clientX < b.left ||
              event.clientX > b.right ||
              event.clientY < b.top ||
              event.clientY > b.bottom)
          )
            onClose()
        }
      }}
    >
      {children}
    </dialog>
  )
}
