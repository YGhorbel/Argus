"use client"

import { useState, useEffect, Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import Link from "next/link"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { gfsDiff, gfsCheckout, GfsDiff, Company, CompanyDiff } from "@/lib/api"
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react"

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtDate(raw: string) {
  const parts = raw.split(" ")
  return parts.length >= 4 ? `${parts[1]} ${parts[2]} ${parts[4] ?? ""}`.trim() : raw
}

function fmtEmployees(n: number | null | undefined) {
  if (n == null) return "—"
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function Tier({ tier }: { tier: string | null | undefined }) {
  if (!tier) return <span className="text-term-dim font-mono text-[10px] font-black">—</span>
  const color =
    tier === "A" ? "text-term-green border-term-green/40 bg-term-green/10" :
    tier === "B" ? "text-term-blue  border-term-blue/40  bg-term-blue/10"  :
    tier === "C" ? "text-term-amber border-term-amber/40 bg-term-amber/10" :
                   "text-term-dim   border-term-dim/40"
  return (
    <span className={`inline-flex h-5 px-2 border items-center font-mono text-[10px] font-black uppercase tracking-widest leading-none ${color}`}>
      {tier}
    </span>
  )
}

function ScoreDelta({ before, after, delta }: {
  before: number | null | undefined
  after:  number | null | undefined
  delta:  number
}) {
  const up = delta > 0
  return (
    <span className={`font-mono text-[10px] font-black tabular-nums ${up ? "text-term-green" : "text-term-red"}`}>
      {before ?? 0}&thinsp;→&thinsp;{after ?? 0}&ensp;
      <span>{up ? "▲" : "▼"}{Math.abs(delta)}</span>
    </span>
  )
}

// ── Diff row ──────────────────────────────────────────────────────────────────

const ROW_GRID = "grid grid-cols-[20px_112px_1fr_56px_96px_40px_176px] items-center"

function DiffRow({
  prefix, prefixColor, bg, company, scoreCell,
}: {
  prefix:      "+" | "-" | " "
  prefixColor: string
  bg:          string
  company:     Company
  scoreCell?:  React.ReactNode
}) {
  return (
    <div className={`${ROW_GRID} font-mono text-xs ${bg} hover:brightness-110 transition-all`}>
      <span className={`text-center font-black select-none py-1.5 ${prefixColor}`}>{prefix}</span>
      <span className="text-term-muted truncate px-2 py-1.5 border-r border-term-border/40">
        {company.domain ?? "—"}
      </span>
      <span className="text-term-text font-semibold truncate px-3 py-1.5">{company.name}</span>
      <span className="text-term-muted tabular-nums text-right px-2 py-1.5 hidden md:block">
        {fmtEmployees(company.employee_count)}
      </span>
      <span className="text-right px-3 py-1.5">
        {scoreCell ?? <span className="text-term-muted tabular-nums font-black">{company.icp_score ?? "—"}</span>}
      </span>
      <span className="text-center px-1 py-1.5"><Tier tier={company.icp_tier} /></span>
      <span className="text-term-muted truncate px-3 py-1.5 hidden lg:block">
        {company.description ?? "—"}
      </span>
    </div>
  )
}

function RowHeader() {
  return (
    <div className={`${ROW_GRID} font-mono text-[9px] font-black uppercase tracking-widest text-term-dim
      border-b-2 border-term-border bg-term-surface`}>
      <span className="py-1.5" />
      <span className="px-2 py-1.5 border-r border-term-border/40">domain</span>
      <span className="px-3 py-1.5">company</span>
      <span className="text-right px-2 py-1.5 hidden md:block">empl.</span>
      <span className="text-right px-3 py-1.5">score</span>
      <span className="text-center px-1 py-1.5">tier</span>
      <span className="px-3 py-1.5 hidden lg:block">description</span>
    </div>
  )
}

// ── Section ───────────────────────────────────────────────────────────────────

function DiffSection({
  marker, markerColor, label, count, defaultOpen, children,
}: {
  marker: string; markerColor: string; label: string
  count: number; defaultOpen: boolean; children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="border-2 border-term-border overflow-hidden">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-3 px-4 py-3
          bg-term-s2 hover:bg-term-s3 transition-colors text-left"
      >
        <span className={`font-mono text-[10px] font-black uppercase tracking-widest w-24 shrink-0 ${markerColor}`}>
          @@ {marker}
        </span>
        <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted flex-1">
          {label}
          <span className="text-term-dim ml-2">({count} {count === 1 ? "company" : "companies"})</span>
        </span>
        {open
          ? <ChevronDown className="w-3.5 h-3.5 text-term-dim shrink-0" />
          : <ChevronRight className="w-3.5 h-3.5 text-term-dim shrink-0" />
        }
      </button>
      {open && (
        count === 0
          ? <p className="font-mono text-[10px] font-black uppercase tracking-widest text-term-dim px-6 py-4">// empty</p>
          : <><RowHeader />{children}</>
      )}
    </div>
  )
}

// ── Inner page ────────────────────────────────────────────────────────────────

// Step durations in ms — approximate time for each GFS operation
const DIFF_STEPS = [
  { label: (a: string, b: string) => `$ gfs checkout ${a}`, delay: 0 },
  { label: (_a: string, _b: string) => "reading database state A…", delay: 2500 },
  { label: (_a: string, b: string) => `$ gfs checkout ${b}`, delay: 5000 },
  { label: (_a: string, _b: string) => "reading database state B…", delay: 7500 },
  { label: (_a: string, _b: string) => "$ gfs checkout main", delay: 10000 },
  { label: (_a: string, _b: string) => "computing diff…", delay: 12000 },
]

function DiffLoadingSteps({ hashA, hashB }: { hashA: string; hashB: string }) {
  const [step, setStep] = useState(0)
  const shortA = hashA.slice(0, 7)
  const shortB = hashB.slice(0, 7)

  useEffect(() => {
    const timers = DIFF_STEPS.slice(1).map((s, i) =>
      setTimeout(() => setStep(i + 1), s.delay)
    )
    return () => timers.forEach(clearTimeout)
  }, [])

  return (
    <div className="max-w-sm mx-auto py-20 space-y-3">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-1.5 h-1.5 bg-term-yellow animate-ping shrink-0" />
        <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
          $ gfs diff {shortA}..{shortB}
        </span>
      </div>
      {DIFF_STEPS.map((s, i) => (
        <div key={i} className={`flex items-center gap-3 transition-opacity duration-300 ${i > step ? "opacity-20" : "opacity-100"}`}>
          <span className={`font-mono text-[9px] shrink-0 ${i < step ? "text-term-green" : i === step ? "text-term-yellow animate-pulse" : "text-term-dim"}`}>
            {i < step ? "✓" : i === step ? "›" : "·"}
          </span>
          <span className={`font-mono text-[10px] font-black uppercase tracking-widest ${i < step ? "text-term-dim" : i === step ? "text-term-text" : "text-term-dim"}`}>
            {s.label(shortA, shortB)}
          </span>
        </div>
      ))}
    </div>
  )
}

function DiffInner() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const hashA = searchParams.get("a") ?? ""
  const hashB = searchParams.get("b") ?? ""
  const [restoring, setRestoring] = useState(false)

  const { data: diff, isLoading, error } = useQuery<GfsDiff>({
    queryKey: ["gfs-diff", hashA, hashB],
    queryFn: () => gfsDiff(hashA, hashB),
    enabled: !!hashA && !!hashB,
    staleTime: Infinity,
    retry: 1,
  })

  async function handleRestoreMain() {
    setRestoring(true)
    try {
      await gfsCheckout("main")
      await queryClient.invalidateQueries({ queryKey: ["gfs-status"] })
      await queryClient.invalidateQueries({ queryKey: ["gfs-log"] })
      router.push("/")
    } catch {
      setRestoring(false)
    }
  }

  if (!hashA || !hashB) return (
    <div className="font-mono text-[10px] font-black uppercase tracking-widest text-term-red py-20 text-center">
      error: missing hash params —{" "}
      <Link href="/" className="text-term-yellow underline">gfs log</Link>
    </div>
  )

  if (isLoading) return <DiffLoadingSteps hashA={hashA} hashB={hashB} />

  if (error) return (
    <div className="space-y-4 py-20 text-center">
      <p className="font-mono text-[10px] font-black uppercase tracking-widest text-term-red">
        fatal: {error instanceof Error ? error.message : String(error)}
      </p>
      <Link href="/" className="font-mono text-[10px] font-black uppercase tracking-widest text-term-yellow hover:underline">
        ← gfs log
      </Link>
    </div>
  )

  if (!diff) return null

  const { run_a, run_b, summary } = diff

  return (
    <div className="space-y-4">

      {/* Breadcrumb + restore */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
          <Link href="/" className="hover:text-term-yellow transition-colors">gfs log</Link>
          <span className="text-term-dim">/</span>
          <span className="text-term-text">diff</span>
          <span className="text-term-dim">{run_a.hash}..{run_b.hash}</span>
        </div>
        <button
          onClick={handleRestoreMain}
          disabled={restoring}
          className="flex items-center gap-1.5 font-mono text-[9px] font-black uppercase tracking-widest
            bg-term-s3 hover:bg-term-b2 border-2 border-term-border
            text-term-muted hover:text-term-text px-3 py-1.5 transition-colors disabled:opacity-40"
        >
          <RotateCcw className={`w-3 h-3 ${restoring ? "animate-spin" : ""}`} />
          {restoring ? "restoring…" : "checkout main"}
        </button>
      </div>

      {/* git diff header */}
      <div className="bg-term-surface border-2 border-term-border overflow-hidden">

        <div className="px-4 py-2.5 border-b-2 border-term-border font-mono text-[10px] font-black uppercase tracking-wider">
          <span className="text-term-muted">diff --git </span>
          <span className="text-term-amber">a/{run_a.hash}</span>
          <span className="text-term-muted"> </span>
          <span className="text-term-amber">b/{run_b.hash}</span>
        </div>

        <div className="grid grid-cols-[1fr_32px_1fr] gap-px bg-term-border">

          {/* Run A */}
          <div className="bg-term-surface px-5 py-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-red">--- a</span>
              <code className="font-mono text-[10px] font-black bg-term-red/10 border border-term-red/20 text-term-red px-2 py-0.5">
                {run_a.hash.slice(0, 7)}
              </code>
            </div>
            <p className="text-sm text-term-text font-semibold leading-snug line-clamp-2">
              {run_a.message}
            </p>
            <div className="flex items-center gap-3">
              <p className="font-mono text-[10px] text-term-muted tabular-nums">
                {run_a.date ? fmtDate(run_a.date) : ""}
              </p>
              {summary.total_a != null && (
                <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">
                  {summary.total_a} companies
                </span>
              )}
            </div>
          </div>

          <div className="bg-term-s2 flex items-center justify-center font-mono text-sm text-term-dim select-none font-black">
            →
          </div>

          {/* Run B */}
          <div className="bg-term-surface px-5 py-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-green">+++ b</span>
              <code className="font-mono text-[10px] font-black bg-term-green/10 border border-term-green/20 text-term-green px-2 py-0.5">
                {run_b.hash.slice(0, 7)}
              </code>
            </div>
            <p className="text-sm text-term-text font-semibold leading-snug line-clamp-2">
              {run_b.message}
            </p>
            <div className="flex items-center gap-3">
              <p className="font-mono text-[10px] text-term-muted tabular-nums">
                {run_b.date ? fmtDate(run_b.date) : ""}
              </p>
              {summary.total_b != null && (
                <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">
                  {summary.total_b} companies
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Stat bar */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-1 font-mono text-[10px] font-black uppercase tracking-widest">
        <span>
          <span className="text-term-green">+{summary.added}</span>
          <span className="text-term-dim ml-1">added</span>
        </span>
        <span>
          <span className="text-term-red">-{summary.removed}</span>
          <span className="text-term-dim ml-1">removed</span>
        </span>
        <span>
          <span className="text-term-amber">~{summary.changed}</span>
          <span className="text-term-dim ml-1">changed</span>
        </span>
        <span className="text-term-dim">{summary.unchanged} unchanged</span>
        <span className="ml-auto font-mono text-[9px] text-term-dim">
          {summary.total_a ?? "?"} → {summary.total_b ?? "?"} companies in db
        </span>
      </div>

      {/* Sections */}

      <DiffSection marker="+{added}" markerColor="text-term-green" label="Added" count={summary.added} defaultOpen>
        {(diff.added as Company[]).map((c, i) => (
          <DiffRow key={i} prefix="+" prefixColor="text-term-green" bg="bg-term-green/[0.04]" company={c} />
        ))}
      </DiffSection>

      <DiffSection marker="-{removed}" markerColor="text-term-red" label="Removed" count={summary.removed} defaultOpen>
        {(diff.removed as Company[]).map((c, i) => (
          <DiffRow key={i} prefix="-" prefixColor="text-term-red" bg="bg-term-red/[0.04]" company={c} />
        ))}
      </DiffSection>

      <DiffSection marker="~{changed}" markerColor="text-term-amber" label="Changed" count={summary.changed} defaultOpen>
        {(diff.changed as CompanyDiff[]).map((item, i) => (
          <div key={i}>
            {item.changed_fields && item.changed_fields.length > 0 && (
              <div className="flex items-center gap-1.5 px-4 py-1 bg-term-amber/5 border-b border-term-border/30">
                <span className="font-mono text-[8px] font-black uppercase tracking-widest text-term-amber">changed:</span>
                {item.changed_fields.map(f => (
                  <span key={f} className="font-mono text-[8px] font-black uppercase tracking-widest bg-term-amber/10 border border-term-amber/30 text-term-amber px-1.5 py-0.5">
                    {f}
                  </span>
                ))}
              </div>
            )}
            <DiffRow prefix="-" prefixColor="text-term-red" bg="bg-term-red/[0.04]" company={item.before} />
            <DiffRow prefix="+" prefixColor="text-term-green" bg="bg-term-green/[0.04]"
              company={item.after}
              scoreCell={<ScoreDelta before={item.before.icp_score} after={item.after.icp_score} delta={item.score_delta} />}
            />
          </div>
        ))}
      </DiffSection>

      <DiffSection marker=" {unchanged}" markerColor="text-term-dim" label="Unchanged" count={summary.unchanged} defaultOpen={false}>
        {(diff.unchanged as Company[]).map((c, i) => (
          <DiffRow key={i} prefix=" " prefixColor="text-term-dim" bg="bg-term-surface" company={c} />
        ))}
      </DiffSection>

    </div>
  )
}

export default function DiffPage() {
  return (
    <Suspense fallback={
      <div className="flex flex-col items-center justify-center h-48 gap-3">
        <div className="w-1.5 h-1.5 bg-term-yellow animate-ping" />
        <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">loading diff…</span>
      </div>
    }>
      <DiffInner />
    </Suspense>
  )
}
