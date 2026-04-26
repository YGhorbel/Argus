"use client"

import Link from "next/link"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { useState, useEffect, useCallback } from "react"
import { gfsStatus } from "@/lib/api"
import { Sun, Moon } from "lucide-react"

// ── Theme toggle ──────────────────────────────────────────────────────────────

function ThemeToggle() {
  const [isDark, setIsDark] = useState(true)

  useEffect(() => {
    // Read initial state from the class the FOUC script already applied
    setIsDark(document.documentElement.classList.contains("dark"))
  }, [])

  const toggle = useCallback(() => {
    const next = !isDark
    setIsDark(next)
    document.documentElement.classList.toggle("dark", next)
    try { localStorage.setItem("theme", next ? "dark" : "light") } catch {}
  }, [isDark])

  return (
    <button
      onClick={toggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className="w-7 h-7 flex items-center justify-center
        border-2 border-term-border hover:border-term-b2
        bg-term-s2 hover:bg-term-s3
        text-term-muted hover:text-term-text
        transition-colors"
    >
      {isDark
        ? <Sun  className="w-3.5 h-3.5" />
        : <Moon className="w-3.5 h-3.5" />
      }
    </button>
  )
}

// ── GFS badge ─────────────────────────────────────────────────────────────────

function GfsBadge() {
  const { data: status } = useQuery({
    queryKey: ["gfs-status"],
    queryFn: gfsStatus,
    staleTime: 30_000,
    refetchInterval: 30_000,
  })

  if (!status) return (
    <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-dim hidden sm:inline">
      gfs ○
    </span>
  )

  const isDetached = status.current_branch.length > 20 && /^[0-9a-f]+$/i.test(status.current_branch)
  const label = isDetached ? `detached @ ${status.current_branch.slice(0, 7)}` : status.current_branch

  return (
    <span className={`font-mono text-[10px] font-black uppercase tracking-widest hidden sm:inline
      ${isDetached ? "text-term-amber" : "text-term-muted"}`}>
      <span className={isDetached ? "text-term-amber" : "text-term-green"}>●</span>{" "}{label}
    </span>
  )
}

// ── Root providers ────────────────────────────────────────────────────────────

export default function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          refetchOnWindowFocus: false,   // prevents flood of requests on tab switch
          refetchOnReconnect: false,
        },
      },
    })
  )

  return (
    <QueryClientProvider client={queryClient}>
      <div className="min-h-screen flex flex-col bg-term-bg">

        {/* Header */}
        <header className="border-b-2 border-term-border bg-term-surface sticky top-0 z-40">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-4">

            <Link href="/" className="flex items-center gap-2.5 group">
              <span className="font-mono text-[10px] text-term-dim select-none">$</span>
              <span className="font-mono text-sm font-black uppercase tracking-widest text-term-text group-hover:text-term-yellow transition-colors">
                argus
              </span>
              <span className="w-1.5 h-1.5 bg-term-green animate-pulse ml-0.5" />
            </Link>

            <div className="flex items-center gap-3">
              <GfsBadge />
              <ThemeToggle />
              <Link
                href="/runs/new"
                className="btn-cta px-3 py-1.5"
              >
                + new run
              </Link>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
          {children}
        </main>

        <footer className="border-t-2 border-term-border py-3 text-center font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">
          linkup + gfs
        </footer>

      </div>
    </QueryClientProvider>
  )
}
