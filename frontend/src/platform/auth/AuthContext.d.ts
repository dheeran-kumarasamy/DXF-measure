import type { JSX, ReactNode } from 'react'

export type Role = 'architect' | 'builder' | 'client' | 'dealer' | 'admin'
export type OrgRole = 'head' | 'member'
export type AdminRole = 'super_admin' | 'admin_team'

export interface PlatformUser {
  email: string
  role: Role
  orgRole?: OrgRole | null
  adminRole?: AdminRole | null
  name?: string | null
  organizationName?: string | null
  companyName?: string | null
}

export interface AuthContextType {
  user: PlatformUser | null
  login: (email: string, role: Role, orgRole?: OrgRole | null, adminRole?: AdminRole | null) => void
  logout: () => void
  dxfAuth: {
    loading: boolean
    authEnabled: boolean
    clientId: string
    user: any
    authError: string
  }
  platformUser: PlatformUser | null
  platformToken: string
  googleClientId: string
  handleDxfAuthenticated: (token: string, user: any, rawGoogleCredential?: string) => void
  loginPlatformWithPassword: (email: string, password: string) => Promise<any>
  loginPlatformWithGoogle: (googleCredential: string, role?: 'architect' | 'builder' | 'dealer') => Promise<any>
  logoutPlatform: () => void
  signOutAll: (message?: string) => void
}

export function AuthProvider(props: { children: ReactNode }): JSX.Element
export function useAuth(): AuthContextType
export function RequireAuth(props: { children: JSX.Element; role?: Role }): JSX.Element
export function RequireBuilderProfile(props: { children: JSX.Element }): JSX.Element
