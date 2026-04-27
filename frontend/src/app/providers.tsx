"use client"

import Link from "next/link"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { useState, useEffect, useCallback } from "react"
import { gfsStatus } from "@/lib/api"
import { Sun, Moon } from "lucide-react"

function ThemeToggle() {
  const [isDark, setIsDark] = useState(true)
  useEffect(() => { setIsDark(document.documentElement.classList.contains("dark")) }, [])
  const toggle = useCallback(() => {
    const next = !isDark
    setIsDark(next)
    document.documentElement.classList.toggle("dark", next)
    try { localStorage.setItem("theme", next ? "dark" : "light") } catch {}
  }, [isDark])
  return (
    <button onClick={toggle} aria-label="Toggle theme"
      className="w-7 h-7 flex items-center justify-center cursor-pointer
        border-2 border-term-border hover:border-term-b2 bg-term-s2 hover:bg-term-s3
        text-term-dim hover:text-term-muted transition-colors">
      {isDark ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
    </button>
  )
}

function GfsBadge() {
  const { data: status } = useQuery({
    queryKey: ["gfs-status"],
    queryFn: gfsStatus,
    staleTime: 30_000,
    refetchInterval: 30_000,
  })
  if (!status) return (
    <div className="hidden sm:flex items-center gap-1.5">
      <span className="w-1.5 h-1.5 bg-term-dim" />
      <span className="op-label text-term-dim">gfs offline</span>
    </div>
  )
  const isDetached = status.current_branch.length > 20 && /^[0-9a-f]+$/i.test(status.current_branch)
  const label = isDetached ? `detached @ ${status.current_branch.slice(0, 7)}` : status.current_branch
  return (
    <div className="hidden sm:flex items-center gap-1.5">
      <span className={`w-1.5 h-1.5 ${isDetached ? "dot-yellow" : "dot-green animate-pulse"}`} />
      <span className={`op-label ${isDetached ? "text-term-amber" : "text-term-dim"}`}>{label}</span>
    </div>
  )
}

export default function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, refetchOnReconnect: false } },
  }))

  return (
    <QueryClientProvider client={queryClient}>
      <div className="min-h-screen flex flex-col bg-term-bg">

        {/* Header — border-2, full-width, no max-w constraint */}
        <header className="border-b-2 border-term-border bg-term-surface sticky top-0 z-40 shrink-0">
          <div className="w-full px-5 h-14 flex items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2.5 group cursor-pointer">
              <span className="font-mono text-[10px] font-black text-term-dim select-none">$</span>
              <span className="font-mono text-[15px] font-black uppercase tracking-[0.2em] text-term-text group-hover:text-term-yellow transition-colors">
                argus
              </span>
              <span className="w-1.5 h-1.5 dot-green animate-pulse" />
              <span className="hidden md:inline-flex items-center border-2 border-term-border px-1.5 py-0.5">
                <span className="op-label text-term-dim">v1.0</span>
              </span>
            </Link>
            <div className="flex items-center gap-4">
              <GfsBadge />
              <div className="w-px h-4 bg-term-border hidden sm:block" />
              <ThemeToggle />
            </div>
          </div>
          {/* Yellow accent underline */}
          <div className="h-px bg-term-yellow/20" />
        </header>

        {/* Main — full-bleed, zero padding — children own their own layout */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {children}
        </main>

        <footer className="border-t-2 border-term-border py-2.5 px-5 shrink-0 flex items-center justify-between">
          <span className="op-label text-term-dim">linkup + gfs · argus</span>
          <span className="op-label text-term-dim">deep research · always on</span>
        </footer>
      </div>
    </QueryClientProvider>
  )
}
