import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Who made a change. Changes made without a signed-in user show "System".
export function personName(person: { full_name: string | null; email: string } | null): string {
  return person?.full_name || person?.email || 'System'
}
