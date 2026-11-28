import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

export type ProgramTab =
  | 'overview'
  | 'requirements'
  | 'dates'
  | 'people'
  | 'letters'
  | 'checklist'
  | 'spending'
  | 'cv'
  | 'files'
  | 'history'
export type LibraryTab = 'templates' | 'fields'

export type Route =
  | { name: 'dashboard' }
  | { name: 'digest' }
  | { name: 'calendar' }
  | { name: 'programs'; viewId?: string }
  | { name: 'outreach'; outreachId?: string }
  | { name: 'recommenders' }
  /** `add` opens the Add Expense sheet (from the command palette). */
  | { name: 'spending'; add?: boolean }
  | { name: 'program'; id: string; tab?: ProgramTab }
  | { name: 'library'; tab?: LibraryTab; templateId?: string }
  | { name: 'cv'; id?: string }
  | { name: 'files' }
  | { name: 'trash' }
  | { name: 'mcp' }
  | { name: 'database' }

type Nav = {
  route: Route
  go: (r: Route) => void
  back: () => void
  canGoBack: boolean
}

const NavContext = createContext<Nav | null>(null)

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>([{ name: 'dashboard' }])
  const go = useCallback((r: Route) => setStack((s) => [...s.slice(-30), r]), [])
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), [])
  const value = useMemo(
    () => ({ route: stack[stack.length - 1]!, go, back, canGoBack: stack.length > 1 }),
    [stack, go, back],
  )
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>
}

export function useNav(): Nav {
  const nav = useContext(NavContext)
  if (!nav) throw new Error('useNav outside NavProvider')
  return nav
}
