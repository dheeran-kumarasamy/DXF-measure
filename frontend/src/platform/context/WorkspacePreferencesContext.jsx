import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { DEFAULT_SYSTEM } from '../../units.js'

const UNIT_STORAGE_KEY = 'planohub_unit_system_v1'
const THEME_STORAGE_KEY = 'planohub_theme_v1'

const WorkspacePreferencesContext = createContext({
  unitSystem: DEFAULT_SYSTEM,
  setUnitSystem: () => {},
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
})

function readInitialUnit() {
  try {
    const saved = localStorage.getItem(UNIT_STORAGE_KEY)
    if (saved === 'metric' || saved === 'imperial_ftin') return saved
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SYSTEM
}

function readInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    // ignore storage errors
  }
  return 'light'
}

export function WorkspacePreferencesProvider({ children }) {
  const [unitSystem, setUnitSystemState] = useState(readInitialUnit)
  const [theme, setThemeState] = useState(readInitialTheme)

  useEffect(() => {
    try {
      localStorage.setItem(UNIT_STORAGE_KEY, unitSystem)
    } catch {
      // ignore storage errors
    }
  }, [unitSystem])

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // ignore storage errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme
    }
  }, [theme])

  const setUnitSystem = useCallback((next) => {
    setUnitSystemState(next === 'metric' ? 'metric' : 'imperial_ftin')
  }, [])

  const setTheme = useCallback((next) => {
    setThemeState(next === 'dark' ? 'dark' : 'light')
  }, [])

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const value = useMemo(
    () => ({ unitSystem, setUnitSystem, theme, setTheme, toggleTheme }),
    [unitSystem, setUnitSystem, theme, setTheme, toggleTheme],
  )

  return (
    <WorkspacePreferencesContext.Provider value={value}>
      {children}
    </WorkspacePreferencesContext.Provider>
  )
}

export function useWorkspacePreferences() {
  return useContext(WorkspacePreferencesContext)
}
