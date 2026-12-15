import type { ReactNode } from 'react'

type EmptyStateProps = {
  title: string
  detail: string
  hint?: string
  action?: ReactNode
}

export function EmptyState({ title, detail, hint, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
      {hint && <p className="empty-state__hint">{hint}</p>}
      {action && <div className="empty-state__action">{action}</div>}
    </div>
  )
}
