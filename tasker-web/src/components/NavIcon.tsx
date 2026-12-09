import type { ViewId } from '../app/navigation'

type SvgProps = {
  size?: number
  className?: string
}

const baseProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
}

export function NavIcon({ view, size = 16, className }: { view: ViewId } & SvgProps) {
  if (view === 'obsidian') {
    return (
      <span className={className ? `nav-icon-md ${className}` : 'nav-icon-md'} aria-hidden="true">
        MD
      </span>
    )
  }

  return (
    <svg width={size} height={size} className={className} {...baseProps}>
      {renderNavPaths(view)}
    </svg>
  )
}

function renderNavPaths(view: ViewId) {
  switch (view) {
    case 'dashboard':
      return (
        <>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
        </>
      )
    case 'today':
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2" />
          <path d="M12 19.5v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2.5 12h2" />
          <path d="M19.5 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </>
      )
    case 'plan':
      return (
        <>
          <path d="m3.5 7 1.5 1.5L7.5 6" />
          <path d="M11 7h9.5" />
          <path d="m3.5 12.5 1.5 1.5 2.5-2.5" />
          <path d="M11 12.5h9.5" />
          <path d="M4 18h16.5" />
        </>
      )
    case 'focus':
      return (
        <>
          <circle cx="12" cy="13.5" r="7.5" />
          <path d="M12 10v3.5l2.5 1.5" />
          <path d="M9.5 3h5" />
          <path d="M12 3v3" />
        </>
      )
    case 'planner':
      return (
        <>
          <rect x="3" y="4" width="18" height="4.5" rx="1.25" />
          <rect x="3" y="10.25" width="18" height="4.5" rx="1.25" />
          <rect x="3" y="16.5" width="12" height="4" rx="1.25" />
        </>
      )
    case 'calendar':
      return (
        <>
          <rect x="3" y="4.5" width="18" height="16.5" rx="2" />
          <path d="M8 2.5v4" />
          <path d="M16 2.5v4" />
          <path d="M3 10h18" />
        </>
      )
    case 'upcoming':
      return (
        <>
          <path d="M7 17 17 7" />
          <path d="M8 7h9v9" />
        </>
      )
    case 'overdue':
      return (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4.5" />
          <circle cx="12" cy="16.25" r="0.8" fill="currentColor" stroke="none" />
        </>
      )
    case 'inbox':
      return (
        <>
          <polyline points="21 12 16 12 14 15 10 15 8 12 3 12" />
          <path d="M5.45 5.11 3 12v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6l-2.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
        </>
      )
    case 'unscheduled':
      return (
        <>
          <rect x="3" y="4" width="18" height="4" rx="1" />
          <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
          <path d="M10 12.5h4" />
        </>
      )
    case 'sections':
      return (
        <path d="M3 7a2 2 0 0 1 2-2h4.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      )
    case 'shortcuts':
      return (
        <>
          <rect x="2.5" y="5.5" width="19" height="13" rx="2" />
          <path d="M6.5 9.5h.01" />
          <path d="M10 9.5h.01" />
          <path d="M14 9.5h.01" />
          <path d="M17.5 9.5h.01" />
          <path d="M6.5 12.5h.01" />
          <path d="M10 12.5h.01" />
          <path d="M14 12.5h.01" />
          <path d="M17.5 12.5h.01" />
          <path d="M8 15.5h8" />
        </>
      )
    case 'settings':
      return (
        <>
          <path d="M4 6h4" />
          <path d="M12 6h8" />
          <circle cx="10" cy="6" r="2" />
          <path d="M4 12h10" />
          <path d="M18 12h2" />
          <circle cx="16" cy="12" r="2" />
          <path d="M4 18h6" />
          <path d="M14 18h6" />
          <circle cx="12" cy="18" r="2" />
        </>
      )
    case 'section':
      return (
        <path d="M3 7a2 2 0 0 1 2-2h4.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      )
    case 'smart':
      return <polygon points="12 3 21 12 12 21 3 12 12 3" />
  }
}

export function ChevronIcon({ open, size = 12 }: { open: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      className={open ? 'sidebar__chevron-svg is-open' : 'sidebar__chevron-svg'}
      {...baseProps}
      strokeWidth={2}
    >
      <polyline points="9 6 15 12 9 18" />
    </svg>
  )
}

export function PlusIcon({ size = 13 }: SvgProps) {
  return (
    <svg width={size} height={size} {...baseProps} strokeWidth={2}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  )
}

export function SidebarToggleIcon({ collapsed, size = 16 }: { collapsed: boolean; size?: number }) {
  return (
    <svg width={size} height={size} {...baseProps}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
      {collapsed ? <path d="m13 10 2 2-2 2" /> : <path d="m15 10-2 2 2 2" />}
    </svg>
  )
}

export function MoreVerticalIcon({ size = 14 }: SvgProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="19" r="1.75" />
    </svg>
  )
}

export function PinIcon({ size = 11 }: SvgProps) {
  return (
    <svg width={size} height={size} className="sidebar__pin-icon" {...baseProps} strokeWidth={2}>
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 1 1-1h.5V3h-9v2H8a1 1 0 0 1 1 1z" />
    </svg>
  )
}
