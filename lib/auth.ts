// -----------------------------------------------------------------------------
// Auth Helper
// -----------------------------------------------------------------------------
// Server-side utilities for getting the current user's profile and role.
// Use these in server components and server actions.

import { createClient } from '@/lib/supabase/server'
import { homeFor, type UserRole } from '@/lib/roles'
import { notFound, redirect } from 'next/navigation'

// The shape of a user profile from the database
export type UserProfile = {
  id: string
  email: string
  full_name: string | null
  role: UserRole
  is_active: boolean
  created_at: string
  updated_at: string
}

// Gets the current user's profile (including their role) from the database.
// Returns null if the user is not logged in or their profile doesn't exist.
export async function getUserProfile(): Promise<UserProfile | null> {
  const supabase = await createClient()

  // First check if there's an authenticated user session
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user) return null

  // Then fetch their profile row (which includes the role field)
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  if (profileError || !profile) return null

  return profile as UserProfile
}

// Gets the current user's profile and redirects to login if not authenticated.
// Use this in protected server components to guarantee a logged-in user.
export async function requireAuth(): Promise<UserProfile> {
  const profile = await getUserProfile()

  if (!profile) {
    redirect('/')
  }

  return profile
}

// Gets the current user's profile and redirects if they are not an admin.
// Everyone else goes to the page of their own role.
// Use this in admin-only server components.
export async function requireAdmin(): Promise<UserProfile> {
  const profile = await requireAuth()

  if (profile.role !== 'admin') {
    redirect(homeFor(profile.role))
  }

  return profile
}

// Like requireAdmin, but also refuses an admin whose account was deactivated.
// This matches is_active_admin() in the database.
export async function requireActiveAdmin(): Promise<UserProfile> {
  const profile = await requireAdmin()

  if (!profile.is_active) {
    redirect('/warehouse')
  }

  return profile
}

// For the reports and the Transaction Log: an active admin or an active
// accounting user.
// This matches can_view_reports() in the database.
export async function requireReportUser(): Promise<UserProfile> {
  const profile = await requireAuth()

  if (profile.role !== 'admin' && profile.role !== 'accounting') {
    redirect(homeFor(profile.role))
  }

  if (!profile.is_active) {
    // The Reports page is the home of an accounting user, so sending them
    // anywhere could bring them back here again and again
    if (profile.role === 'accounting') notFound()
    redirect('/warehouse')
  }

  return profile
}

// For the Warehouse page and its forms: an admin or a warehouse user.
// Whether the user is active is not checked here. The database refuses new
// movements from a deactivated user, see can_log_movements() there.
export async function requireWarehouseUser(): Promise<UserProfile> {
  const profile = await requireAuth()

  if (profile.role !== 'admin' && profile.role !== 'warehouse') {
    redirect(homeFor(profile.role))
  }

  return profile
}
