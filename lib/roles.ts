// -----------------------------------------------------------------------------
// User Roles
// -----------------------------------------------------------------------------
// The roles a user can have, and the page each role starts on:
//   admin       everything
//   warehouse   the Warehouse page: view stock and log movements
//   accounting  view, export and save reports, and view transactions, with costs;
//              starts on the Reports page
//
// Which role may open what is checked in lib/auth.ts and by the access rules of
// the database. The roles are the values of user_role in the database.
//
// There is no database code here, so the browser can use it too, and it can be
// tested on its own.
// -----------------------------------------------------------------------------

export type UserRole = 'admin' | 'warehouse' | 'accounting'

// Every role, in the order of the lists on the Users page
export const USER_ROLES: readonly { value: UserRole; label: string }[] = [
  { value: 'admin', label: 'Admin' },
  { value: 'warehouse', label: 'Warehouse' },
  { value: 'accounting', label: 'Accounting' },
]

export const roleLabel = (role: UserRole) => USER_ROLES.find(({ value }) => value === role)?.label ?? role

// The browser can send anything, so check that it is one of the roles
export function isUserRole(value: unknown): value is UserRole {
  return USER_ROLES.some((role) => role.value === value)
}

// The page a user starts on, and goes back to from a page that is not for them
const HOMES: Record<UserRole, string> = {
  admin: '/dashboard', warehouse: '/warehouse', accounting: '/reports',
}
export const homeFor = (role: UserRole) => HOMES[role]
