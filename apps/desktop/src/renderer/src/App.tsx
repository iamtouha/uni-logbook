import { useEffect, useState, type ReactNode } from 'react'
import { CalendarScreen } from './calendar/CalendarScreen.tsx'
import { CommandPalette, shortcutLabel } from './CommandPalette.tsx'
import { CvScreen } from './cv/CvScreen.tsx'
import { DashboardScreen } from './dashboard/DashboardScreen.tsx'
import { DatabaseScreen } from './DatabaseScreen.tsx'
import { DigestScreen } from './digest/DigestScreen.tsx'
import { FilesScreen } from './files/FilesScreen.tsx'
import { call, useQuery } from './lib/api.ts'
import { NavProvider, useNav, type Route } from './lib/nav.tsx'
import { RecommendersScreen } from './letters/RecommendersScreen.tsx'
import { LibraryScreen } from './library/LibraryScreen.tsx'
import { McpScreen } from './mcp/McpScreen.tsx'
import { OutreachScreen } from './outreach/OutreachScreen.tsx'
import { ProgramScreen } from './program/ProgramScreen.tsx'
import { ProgramsScreen } from './programs/ProgramsScreen.tsx'
import { SpendingScreen } from './spending/SpendingScreen.tsx'
import { TrashScreen } from './trash/TrashScreen.tsx'
import { cx, IconButton } from './ui/controls.tsx'
import {
  IconCalendar,
  IconCv,
  IconDatabase,
  IconFolder,
  IconGauge,
  IconLayers,
  IconMail,
  IconPeople,
  IconPlug,
  IconPrograms,
  IconSearch,
  IconSun,
  IconTrash,
  IconView,
  IconWallet,
} from './ui/icons.tsx'

export function App() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  return (
    <NavProvider>
      <div className="flex h-full min-w-[960px] overflow-hidden">
        <Sidebar onSearch={() => setPaletteOpen(true)} />
        <Screen />
        <NotificationNavigation />
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </div>
    </NavProvider>
  )
}

/** Opens the program of a clicked reminder notification when the window comes forward. */
function NotificationNavigation() {
  const { go } = useNav()
  useEffect(() => {
    const take = () =>
      void call('app:takeNavigation').then((n) => {
        if (n && 'programId' in n) go({ name: 'program', id: n.programId, tab: 'dates' })
        if (n && 'screen' in n) go({ name: n.screen })
      })
    take()
    window.addEventListener('focus', take)
    return () => window.removeEventListener('focus', take)
  }, [go])
  return null
}

function Screen() {
  const { route } = useNav()
  switch (route.name) {
    case 'dashboard':
      return <DashboardScreen />
    case 'digest':
      return <DigestScreen />
    case 'calendar':
      return <CalendarScreen />
    case 'programs':
      return <ProgramsScreen viewId={route.viewId} />
    case 'program':
      return <ProgramScreen key={route.id} id={route.id} tab={route.tab} />
    case 'outreach':
      return <OutreachScreen key={route.outreachId ?? ''} outreachId={route.outreachId} />
    case 'recommenders':
      return <RecommendersScreen />
    case 'spending':
      return <SpendingScreen key={String(route.add ?? false)} add={route.add} />
    case 'library':
      return <LibraryScreen tab={route.tab} templateId={route.templateId} />
    case 'cv':
      return <CvScreen id={route.id} />
    case 'files':
      return <FilesScreen />
    case 'trash':
      return <TrashScreen />
    case 'mcp':
      return <McpScreen />
    case 'database':
      return <DatabaseScreen />
  }
}

function NavItem({
  to,
  active,
  icon,
  children,
  count,
}: {
  to: Route
  active: boolean
  icon: ReactNode
  children: ReactNode
  count?: number
}) {
  const { go } = useNav()
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={() => go(to)}
      className={cx(
        'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left',
        active ? 'bg-accent font-medium text-white' : 'text-ink hover:bg-fill',
      )}
    >
      <span className={active ? 'text-white' : 'text-accent'}>{icon}</span>
      <span className="flex-1 truncate">{children}</span>
      {count !== undefined && (
        <span className={cx('text-xs', active ? 'text-white' : 'text-ink-3')}>{count}</span>
      )}
    </button>
  )
}

function Sidebar({ onSearch }: { onSearch: () => void }) {
  const { route } = useNav()
  const views = useQuery('views:list')
  const programs = useQuery('programs:list', {})
  const outreach = useQuery('outreach:list', {})
  const mcp = useQuery('mcp:status')
  const spending = useQuery('spending:summary', {})
  const files = useQuery('files:list', {})
  const trash = useQuery('trash:list')
  const isPrograms = (route.name === 'programs' && !route.viewId) || route.name === 'program'

  return (
    <nav
      aria-label="Main"
      className="flex w-[220px] shrink-0 flex-col border-r border-line-strong bg-sidebar"
    >
      <div className="drag flex h-[52px] shrink-0 items-center justify-end px-2.5">
        <IconButton label={`Search (${shortcutLabel('K')})`} onClick={onSearch}>
          <IconSearch />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto px-2.5 pb-2.5">
        <div className="flex flex-col gap-px">
          <span className="px-2 pb-1 text-[11px] font-semibold text-ink-3">Tracker</span>
          <NavItem
            to={{ name: 'dashboard' }}
            active={route.name === 'dashboard'}
            icon={<IconGauge />}
          >
            Dashboard
          </NavItem>
          <NavItem to={{ name: 'digest' }} active={route.name === 'digest'} icon={<IconSun />}>
            Today
          </NavItem>
          <NavItem
            to={{ name: 'calendar' }}
            active={route.name === 'calendar'}
            icon={<IconCalendar />}
          >
            Calendar
          </NavItem>
          <NavItem
            to={{ name: 'programs' }}
            active={isPrograms}
            icon={<IconPrograms />}
            count={programs.data?.length}
          >
            Programs
          </NavItem>
          <NavItem
            to={{ name: 'outreach' }}
            active={route.name === 'outreach'}
            icon={<IconMail />}
            count={outreach.data?.overdue || undefined}
          >
            Outreach
          </NavItem>
          <NavItem
            to={{ name: 'recommenders' }}
            active={route.name === 'recommenders'}
            icon={<IconPeople />}
          >
            Recommenders
          </NavItem>
          <NavItem
            to={{ name: 'spending' }}
            active={route.name === 'spending'}
            icon={<IconWallet />}
            count={spending.data?.overdue || undefined}
          >
            Spending
          </NavItem>
        </div>
        <div className="flex flex-col gap-px">
          <span className="px-2 pb-1 text-[11px] font-semibold text-ink-3">Library</span>
          <NavItem to={{ name: 'library' }} active={route.name === 'library'} icon={<IconLayers />}>
            Fields &amp; Templates
          </NavItem>
          <NavItem to={{ name: 'cv' }} active={route.name === 'cv'} icon={<IconCv />}>
            CV
          </NavItem>
          <NavItem
            to={{ name: 'files' }}
            active={route.name === 'files'}
            icon={<IconFolder />}
            count={files.data?.length || undefined}
          >
            Files
          </NavItem>
        </div>
        <div className="flex flex-col gap-px">
          <span className="px-2 pb-1 text-[11px] font-semibold text-ink-3">Saved Views</span>
          {views.data?.length === 0 && (
            <span className="px-2 text-xs text-ink-3">Save filters from the Programs table.</span>
          )}
          {views.data?.map((v) => (
            <NavItem
              key={v.id}
              to={{ name: 'programs', viewId: v.id }}
              active={route.name === 'programs' && route.viewId === v.id}
              icon={<IconView />}
            >
              {v.name}
            </NavItem>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-px px-2.5 pb-3">
        <NavItem
          to={{ name: 'trash' }}
          active={route.name === 'trash'}
          icon={<IconTrash />}
          count={trash.data?.items.length || undefined}
        >
          Recently Deleted
        </NavItem>
        <NavItem
          to={{ name: 'mcp' }}
          active={route.name === 'mcp'}
          icon={<IconPlug />}
          count={mcp.data?.pending || undefined}
        >
          MCP
        </NavItem>
        <NavItem
          to={{ name: 'database' }}
          active={route.name === 'database'}
          icon={<IconDatabase />}
        >
          Database
        </NavItem>
      </div>
    </nav>
  )
}
