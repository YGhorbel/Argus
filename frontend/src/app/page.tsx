"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { gfsLog, gfsCheckout, gfsStatus, GfsCommit, GfsStatus } from "@/lib/api"
import { GitCompare, ExternalLink, Plus, RotateCcw } from "lucide-react"

// Grid column template — shared between header and every row
const GRID = "grid grid-cols-[14px_8px_64px_52px_1fr_96px_76px] items-center gap-3"

// ── Commit row ────────────────────────────────────────────────────────────────

function CommitRow({
  commit, checked, disableCheck, onToggle, onView, isChecking,
}: {
  commit: GfsCommit
  checked: boolean
  disableCheck: boolean
  onToggle: () => void
  onView: () => void
  isChecking: boolean
}) {
  const isInitial = commit.message.includes("initial: empty schema")

  return (
    <div
      className={`group ${GRID} px-4 py-2.5 border-b-2 border-term-border hover:bg-term-s2 transition-colors
        ${checked ? "bg-term-s3" : ""}
        ${commit.is_head ? "border-l-2 border-l-term-green" : "border-l-2 border-l-transparent"}
      `}
    >
      {/* 1 — Checkbox */}
      <input
        type="checkbox"
        checked={checked}
        disabled={disableCheck}
        onChange={onToggle}
        className="w-3.5 h-3.5 accent-[#ffcb52] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
      />

      {/* 2 — Status dot */}
      <span className={`w-2 h-2 justify-self-center
        ${commit.is_head ? "bg-term-green shadow-[0_0_6px_#10b981]" : "bg-term-dim"}`}
      />

      {/* 3 — Hash */}
      <span className={`font-mono text-xs tabular-nums truncate font-black
        ${commit.is_head ? "text-term-green" : "text-term-muted"}`}>
        {commit.hash}
      </span>

      {/* 4 — HEAD badge */}
      <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-green">
        {commit.is_head ? "[HEAD]" : ""}
      </span>

      {/* 5 — Message */}
      <span className="text-sm truncate min-w-0">
        {isInitial
          ? <span className="text-term-dim font-mono text-xs font-black uppercase tracking-widest">∅ empty schema baseline</span>
          : <span className="text-term-text font-semibold">{commit.message}</span>
        }
      </span>

      {/* 6 — Date */}
      <span className="font-mono text-[10px] text-term-dim text-right hidden sm:block tabular-nums">
        {commit.date ? commit.date.split(" ").slice(1, 4).join(" ") : ""}
      </span>

      {/* 7 — View action */}
      <button
        onClick={onView}
        disabled={isChecking}
        className="w-[76px] flex items-center justify-center gap-1
          font-mono text-[9px] font-black uppercase tracking-widest
          opacity-0 group-hover:opacity-100 transition-opacity
          bg-term-s3 hover:bg-term-b2 border-2 border-term-border
          text-term-muted hover:text-term-text px-2 py-1.5
          disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {isChecking
          ? <span className="animate-pulse text-[9px]">loading…</span>
          : <><ExternalLink className="w-3 h-3 shrink-0" /><span>view</span></>
        }
      </button>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function HomePage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [selectedHashes, setSelectedHashes] = useState<Set<string>>(new Set())
  const [checkingHash, setCheckingHash]     = useState<string | null>(null)
  const [checkoutError, setCheckoutError]   = useState<string | null>(null)
  const [restoringMain, setRestoringMain]   = useState(false)

  const { data: commits, isLoading, error } = useQuery({
    queryKey: ["gfs-log"],
    queryFn: () => gfsLog(50),
    refetchInterval: 15_000,
  })

  // Read gfs-status from the shared cache populated by GfsBadge in providers.tsx.
  // No refetchInterval here — providers.tsx already polls every 30s.
  const { data: status } = useQuery<GfsStatus>({
    queryKey: ["gfs-status"],
    queryFn: gfsStatus,
    staleTime: 30_000,
  })

  const isDetached = status
    ? (status.current_branch.length > 20 && /^[0-9a-f]+$/i.test(status.current_branch))
    : false

  async function handleRestoreMain() {
    setRestoringMain(true)
    try {
      await gfsCheckout("main")
      await queryClient.invalidateQueries({ queryKey: ["gfs-status"] })
      await queryClient.invalidateQueries({ queryKey: ["gfs-log"] })
    } finally {
      setRestoringMain(false)
    }
  }

  function toggleSelect(hash: string) {
    setSelectedHashes(prev => {
      const next = new Set(prev)
      next.has(hash) ? next.delete(hash) : next.add(hash)
      return next
    })
  }

  async function handleView(commit: GfsCommit) {
    setCheckingHash(commit.hash)
    setCheckoutError(null)
    try {
      const result = await gfsCheckout(commit.full_hash)
      await queryClient.invalidateQueries({ queryKey: ["gfs-status"] })
      await queryClient.invalidateQueries({ queryKey: ["gfs-log"] })
      if (result.current_run) {
        router.push(`/runs/${result.current_run.id}/export`)
      }
    } catch (e) {
      setCheckoutError(e instanceof Error ? e.message : "Checkout failed")
    } finally {
      setCheckingHash(null)
    }
  }

  function handleCompare() {
    if (!commits) return
    const hashes = Array.from(selectedHashes)
    const sorted = hashes.sort((x, y) => {
      const ix = commits.findIndex(c => c.hash === x)
      const iy = commits.findIndex(c => c.hash === y)
      return iy - ix
    })
    const fullA = commits.find(c => c.hash === sorted[0])?.full_hash ?? sorted[0]
    const fullB = commits.find(c => c.hash === sorted[1])?.full_hash ?? sorted[1]
    router.push(`/runs/diff?a=${fullA}&b=${fullB}`)
  }

  // ── States ─────────────────────────────────────────────────────────────────

  if (isLoading) return (
    <div className="flex flex-col items-center justify-center h-48 gap-3">
      <div className="w-1.5 h-1.5 bg-term-yellow animate-ping" />
      <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">$ gfs log…</span>
    </div>
  )

  if (error) return (
    <div className="font-mono text-[10px] font-black uppercase tracking-widest text-term-red py-20 text-center">
      fatal: {error instanceof Error ? error.message : "GFS unavailable"}
    </div>
  )

  if (!commits || commits.length === 0) return (
    <div className="max-w-lg mx-auto py-24 text-center space-y-6">
      <div className="font-mono space-y-1.5">
        <p className="text-[10px] font-black uppercase tracking-widest text-term-muted">$ gfs log</p>
        <p className="text-[10px] font-black uppercase tracking-widest text-term-dim">fatal: no commits yet</p>
      </div>
      <Link
        href="/runs/new"
        className="inline-flex items-center gap-2 font-mono text-[10px] font-black uppercase tracking-widest
          btn-cta px-5 py-2.5"
      >
        <Plus className="w-4 h-4 text-term-yellow" />
        new run
      </Link>
    </div>
  )

  // ── Main ───────────────────────────────────────────────────────────────────

  return (
    <div className="pb-24">

      {/* Page header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <span className="font-mono text-sm font-black uppercase tracking-wider text-term-muted">$ gfs log</span>
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">
            {commits.length} commit{commits.length !== 1 ? "s" : ""}
          </span>
        </div>
        <Link
          href="/runs/new"
          className="flex items-center gap-1.5 font-mono text-[9px] font-black uppercase tracking-widest
            btn-cta px-3 py-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          new run
        </Link>
      </div>

      {/* Detached HEAD warning */}
      {isDetached && (
        <div className="flex items-center justify-between
          bg-term-amber/10 border-2 border-term-amber/30 px-4 py-2.5 mb-4">
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-amber">
            ⚠ detached head — viewing{" "}
            <span className="text-term-dim">{status?.current_branch.slice(0, 7)}</span>
            {" "}· commits after this point hidden
          </span>
          <button
            onClick={handleRestoreMain}
            disabled={restoringMain}
            className="flex items-center gap-1.5 ml-4 shrink-0
              font-mono text-[9px] font-black uppercase tracking-widest
              bg-term-s3 hover:bg-term-b2 border-2 border-term-border
              text-term-muted hover:text-term-text px-2.5 py-1 transition-colors disabled:opacity-40"
          >
            <RotateCcw className={`w-3 h-3 ${restoringMain ? "animate-spin" : ""}`} />
            {restoringMain ? "restoring…" : "restore main"}
          </button>
        </div>
      )}

      {checkoutError && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-2 mb-4
          font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
          error: {checkoutError}
        </div>
      )}

      {/* Table */}
      <div className="border-2 border-term-border overflow-hidden">

        {/* Column headers */}
        <div className={`${GRID} px-4 py-2 border-b-2 border-term-border bg-term-s2`}>
          <span />
          <span />
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">hash</span>
          <span />
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">message</span>
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim text-right hidden sm:block">date</span>
          <span />
        </div>

        {/* Rows */}
        {commits.map(commit => (
          <CommitRow
            key={commit.hash}
            commit={commit}
            checked={selectedHashes.has(commit.hash)}
            disableCheck={selectedHashes.size >= 2 && !selectedHashes.has(commit.hash)}
            onToggle={() => toggleSelect(commit.hash)}
            onView={() => handleView(commit)}
            isChecking={checkingHash === commit.hash}
          />
        ))}
      </div>

      {/* Select hint */}
      {selectedHashes.size === 1 && (
        <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim text-center mt-4">
          select one more commit to compare
        </p>
      )}

      {/* Compare bar */}
      {selectedHashes.size === 2 && (
        <div className="fixed bottom-0 left-0 right-0 z-50
          border-t-2 border-term-border bg-term-surface/95 backdrop-blur-sm
          px-6 py-3">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
            <span className="font-mono text-xs text-term-muted truncate tabular-nums">
              {Array.from(selectedHashes).join(" ↔ ")}
            </span>
            <button
              onClick={handleCompare}
              className="flex items-center gap-2 shrink-0
                font-mono text-[10px] font-black uppercase tracking-widest
                btn-cta px-4 py-2"
            >
              <GitCompare className="w-4 h-4" />
              gfs diff →
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
