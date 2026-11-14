"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { LayoutDashboard, Gavel, Users, User, Settings, LogOut, ArrowLeftRight, Menu, Search, History, PencilLine } from "lucide-react"
import type { Role } from "@/types"

const navItems: { href: string; label: string; icon: typeof LayoutDashboard; roles?: Role[] }[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/auction", label: "Auction", icon: Gavel },
  { href: "/players", label: "Players", icon: Search },
  { href: "/history", label: "History", icon: History },
  { href: "/my-team", label: "My Team", icon: User, roles: ["team"] },
  { href: "/teams", label: "Teams", icon: Users },
  // Standings merged into /dashboard ("Overview") — the two rendered the same
  // table, and the admin sync form moved with it.
  { href: "/loan-transfers", label: "Loan Transfers", icon: ArrowLeftRight, roles: ["admin", "auction_master"] },
  { href: "/corrections", label: "Corrections", icon: PencilLine, roles: ["admin", "auction_master"] },
  { href: "/settings",  label: "Settings",  icon: Settings },
]

const roleBadgeStyle: Record<Role, string> = {
  admin:          "bg-rose-500/15 text-rose-500 border-rose-500/30",
  auction_master: "bg-amber-500/15 text-amber-500 border-amber-500/30",
  team:           "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
  guest:          "bg-secondary text-muted-foreground border-border",
}

const roleLabel: Record<Role, string> = {
  admin:          "Admin",
  auction_master: "AM",
  team:           "Team",
  guest:          "Guest",
}

interface NavProps {
  displayName: string | null
  role: Role
}

export function Nav({ displayName, role }: NavProps) {
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()

  async function signOut() {
    await supabase.auth.signOut()
    router.push("/login")
    router.refresh()
  }

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/60 bg-background/80 backdrop-blur-sm">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-14 items-center justify-between">
          {/* Logo */}
          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-emerald-500 flex items-center justify-center">
              <span className="text-white font-bold text-xs">S</span>
            </div>
            <span className="font-semibold tracking-tight text-sm">Surat FL</span>
          </Link>

          {/* Nav links — collapses to a dropdown below md, since the full
              inline row doesn't fit a phone width and previously forced the
              layout viewport wider than the visual viewport (breaking
              alignment across the whole page whenever anything triggered a
              reflow, e.g. opening an unrelated dropdown elsewhere). */}
          <nav className="hidden md:flex items-center gap-1">
            {navItems.filter(item => !item.roles || item.roles.includes(role)).map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(
                    "gap-1.5 text-muted-foreground hover:text-foreground relative",
                    pathname === href && "text-foreground font-medium after:absolute after:bottom-0 after:left-2 after:right-2 after:h-[2px] after:bg-foreground after:rounded-t-sm"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                  {label}
                </Button>
              </Link>
            ))}
          </nav>

          {/* Right: identity + actions */}
          <div className="flex items-center gap-1 sm:gap-2">
            {displayName && (
              <div className="hidden sm:flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className={cn("text-[10px] h-5 px-1.5 font-medium", roleBadgeStyle[role])}
                >
                  {roleLabel[role]}
                </Badge>
                <span className="text-sm font-medium text-foreground">{displayName}</span>
              </div>
            )}
            <ThemeToggle />
            <Button
              variant="ghost"
              size="icon"
              onClick={signOut}
              aria-label="Sign out"
              className="hidden md:inline-flex text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.5} />
            </Button>

            {/* Mobile nav — same items, reachable without hover, no fixed-width row to overflow. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Open menu"
                  className="md:hidden text-muted-foreground hover:text-foreground"
                >
                  <Menu className="h-4 w-4" strokeWidth={1.5} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="md:hidden">
                {displayName && (
                  <div className="flex items-center gap-1.5 px-2 py-1.5">
                    <Badge
                      variant="outline"
                      className={cn("text-[10px] h-5 px-1.5 font-medium", roleBadgeStyle[role])}
                    >
                      {roleLabel[role]}
                    </Badge>
                    <span className="text-sm font-medium text-foreground truncate">{displayName}</span>
                  </div>
                )}
                {navItems.filter(item => !item.roles || item.roles.includes(role)).map(({ href, label, icon: Icon }) => (
                  <DropdownMenuItem key={href} asChild className={cn(pathname === href && "bg-accent")}>
                    <Link href={href} className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                      {label}
                    </Link>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem onClick={signOut} className="text-destructive flex items-center gap-2">
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </header>
  )
}
