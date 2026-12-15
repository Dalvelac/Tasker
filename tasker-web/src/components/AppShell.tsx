import type { ReactNode } from 'react'
import type { ViewId } from '../app/navigation'
import type { TaskerConfig } from '../features/config/types'
import type { Section, SectionInput } from '../features/sections/types'
import { Sidebar } from './Sidebar'
import { SidebarToggleIcon } from './NavIcon'

type AppShellProps = {
  activeView: ViewId
  activeSectionId: number | null
  activeSmartId: string | null
  sections: Section[]
  config: TaskerConfig
  sidebarShortcut?: string | null
  children: ReactNode
  statusBar?: ReactNode
  onNavigate: (view: ViewId) => void
  onUpdateConfig: (updater: (prev: TaskerConfig) => TaskerConfig) => void
  onCreateSection: (input: SectionInput) => Promise<void>
  onUpdateSection: (id: number, input: Partial<SectionInput>) => Promise<void>
  onDeleteSection: (id: number) => Promise<void>
}

export function AppShell({
  activeView,
  activeSectionId,
  activeSmartId,
  sections,
  config,
  sidebarShortcut,
  children,
  statusBar,
  onNavigate,
  onUpdateConfig,
  onCreateSection,
  onUpdateSection,
  onDeleteSection,
}: AppShellProps) {
  const sidebarCollapsed = Boolean(config.sidebar.collapsed)

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main-content')?.focus()
        }}
      >
        Skip to content
      </a>
      <Sidebar
        activeView={activeView}
        activeSectionId={activeSectionId}
        activeSmartId={activeSmartId}
        sections={sections}
        config={config}
        sidebarShortcut={sidebarShortcut}
        onNavigate={onNavigate}
        onUpdateConfig={onUpdateConfig}
        onCreateSection={onCreateSection}
        onUpdateSection={onUpdateSection}
        onDeleteSection={onDeleteSection}
      />
      <main className="app-main" id="main-content" tabIndex={-1}>
        {sidebarCollapsed && (
          <button
            className="icon-button sidebar-reopen-btn"
            type="button"
            title={`Open sidebar${sidebarShortcut ? ` (${sidebarShortcut})` : ''}`}
            aria-label="Open sidebar"
            onClick={() =>
              onUpdateConfig((prev) => ({
                ...prev,
                sidebar: {
                  ...prev.sidebar,
                  collapsed: false,
                },
              }))
            }
          >
            <SidebarToggleIcon collapsed={true} />
          </button>
        )}
        {children}
      </main>
      {statusBar}
    </div>
  )
}
