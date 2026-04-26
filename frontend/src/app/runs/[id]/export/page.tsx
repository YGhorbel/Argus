"use client"

import { useState, useEffect, useRef } from "react"
import { useParams } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getRun, getCompanies, exportCSV, commitExport, Company } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import Link from "next/link"
import { Download, ArrowLeft, Check } from "lucide-react"

function TierChip({ tier }: { tier: string | null }) {
  const t = tier || "D"
  const color = t === "A" ? "border-term-green/40 bg-term-green/10 text-term-green"
              : t === "B" ? "border-term-blue/40  bg-term-blue/10  text-term-blue"
              : t === "C" ? "border-term-amber/40 bg-term-amber/10 text-term-amber"
              :              "border-term-dim/40                   text-term-dim"
  return (
    <span className={`inline-flex items-center h-5 px-2 border
      font-mono text-[10px] font-black uppercase tracking-widest leading-none ${color}`}>
      {t}
    </span>
  )
}

export default function ExportPage() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const [includeReengaged, setIncludeReengaged] = useState(false)
  const [commitHash, setCommitHash]             = useState<string | null | undefined>(undefined)
  const [isCommitting, setIsCommitting]         = useState(false)

  const queryClient = useQueryClient()
  const commitStarted = useRef(false)

  const { data: run }          = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId) })
  const { data: allCompanies } = useQuery({ queryKey: ["companies", runId, "all"], queryFn: () => getCompanies(runId, true) })

  // Commit to GFS as soon as the page loads (once per mount)
  useEffect(() => {
    if (commitStarted.current) return
    commitStarted.current = true
    setIsCommitting(true)
    commitExport(runId)
      .then(r => {
        setCommitHash(r.commit_hash)
        queryClient.invalidateQueries({ queryKey: ["run", runId] })
        queryClient.invalidateQueries({ queryKey: ["gfs-log"] })
        queryClient.invalidateQueries({ queryKey: ["gfs-status"] })
      })
      .catch(() => setCommitHash(null))
      .finally(() => setIsCommitting(false))
  }, [runId])

  const companies    = allCompanies || []
  const netNew       = companies.filter((c: Company) => c.dedup_status === "new")
  const alreadyKnown = companies.filter((c: Company) => c.dedup_status === "already_known")
  const disqualified = companies.filter((c: Company) => c.disqualified)
  const tierCounts   = { A: 0, B: 0, C: 0, D: 0 }
  netNew.forEach((c: Company) => { const t = c.icp_tier || "D"; if (t in tierCounts) tierCounts[t as keyof typeof tierCounts]++ })

  const top10 = [...netNew]
    .filter((c: Company) => !c.disqualified)
    .sort((a, b) => (b.icp_score ?? 0) - (a.icp_score ?? 0))
    .slice(0, 10)

  function handleDownload() {
    window.open(exportCSV(runId, includeReengaged), "_blank")
  }

  const completedSteps = (() => {
    const order = ["draft","challenged","searched","deduped","scored","exported"]
    const idx = order.indexOf(run?.status || "draft")
    const steps: number[] = []
    if (idx >= 4) steps.push(1,2,3,4,5)
    if (idx >= 5) steps.push(6)
    return steps
  })()

  const existingHash = run?.gfs_commit

  return (
    <div className="max-w-4xl mx-auto">
      <StepIndicator currentStep={6} completedSteps={completedSteps} />

      <div className="flex items-center justify-between mb-5">
        <span className="font-mono text-sm font-black uppercase tracking-wider text-term-text">export --format csv</span>
        <Link href="/" className="flex items-center gap-1.5
          font-mono text-[9px] font-black uppercase tracking-widest
          text-term-muted hover:text-term-text transition-colors">
          <ArrowLeft className="w-3.5 h-3.5" />gfs log
        </Link>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <div className="bg-term-surface border-2 border-term-border p-4">
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1">total</p>
          <p className="font-mono text-2xl font-black tabular-nums text-term-text">{companies.length}</p>
        </div>
        <div className="bg-term-surface border-2 border-term-green/30 p-4">
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-green mb-1">net-new</p>
          <p className="font-mono text-2xl font-black tabular-nums text-term-green">{netNew.length}</p>
        </div>
        <div className="bg-term-surface border-2 border-term-amber/30 p-4">
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-amber mb-1">known</p>
          <p className="font-mono text-2xl font-black tabular-nums text-term-amber">{alreadyKnown.length}</p>
        </div>
        <div className="bg-term-surface border-2 border-term-red/30 p-4">
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-red mb-1">disqualified</p>
          <p className="font-mono text-2xl font-black tabular-nums text-term-red">{disqualified.length}</p>
        </div>
        {(["A","B","C","D"] as const).map((tier) => {
          const color = tier === "A" ? "border-term-green/30 text-term-green"
                      : tier === "B" ? "border-term-blue/30  text-term-blue"
                      : tier === "C" ? "border-term-amber/30 text-term-amber"
                      :                "border-term-dim/30   text-term-dim"
          return (
            <div key={tier} className={`bg-term-surface border-2 p-4 ${color}`}>
              <p className="font-mono text-[9px] font-black uppercase tracking-widest mb-1">tier {tier}</p>
              <p className="font-mono text-2xl font-black tabular-nums">{tierCounts[tier]}</p>
            </div>
          )
        })}
      </div>

      {/* Download card */}
      <div className="bg-term-surface border-2 border-term-border p-5 mb-5">
        {existingHash && (
          <div className="flex items-center gap-2 mb-4 pb-4 border-b-2 border-term-border">
            <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">last commit</span>
            <code className="font-mono text-[10px] font-black bg-term-green/10 border border-term-green/20 text-term-green px-2 py-0.5">
              {existingHash}
            </code>
          </div>
        )}

        <p className="font-mono text-[10px] text-term-muted mb-4">
          // gfs commit triggered on page load — download is independent
        </p>

        <label className="flex items-center gap-2 font-mono text-[9px] font-black uppercase tracking-widest text-term-muted hover:text-term-text cursor-pointer mb-4 transition-colors">
          <input
            type="checkbox"
            checked={includeReengaged}
            onChange={(e) => setIncludeReengaged(e.target.checked)}
            className="accent-[#ffcb52]"
          />
          include re-engagements
        </label>

        <button
          onClick={handleDownload}
          disabled={isCommitting}
          className="flex items-center gap-2
            font-mono text-[10px] font-black uppercase tracking-widest
            btn-cta px-5 py-2.5"
        >
          <Download className="w-4 h-4" />
          download csv ({netNew.length} contacts)
        </button>

        {isCommitting && (
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mt-3 animate-pulse">
            committing to gfs…
          </p>
        )}
        {!isCommitting && commitHash != null && (
          <div className="flex items-center gap-2 mt-3">
            <Check className="w-3.5 h-3.5 text-term-green" />
            <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-green">committed</span>
            <code className="font-mono text-[10px] font-black bg-term-green/10 border border-term-green/20 text-term-green px-2 py-0.5">
              {commitHash}
            </code>
          </div>
        )}
        {!isCommitting && commitHash === null && (
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-amber mt-3">
            gfs unavailable — commit skipped
          </p>
        )}
      </div>

      {/* Top 10 */}
      {top10.length > 0 && (
        <div className="bg-term-surface border-2 border-term-border overflow-hidden">
          <div className="px-5 py-3 border-b-2 border-term-border">
            <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
              top {top10.length} net-new companies
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b-2 border-term-border">
                  {["tier","company","domain","score","country"].map(h => (
                    <th key={h} className="px-4 py-2.5 text-left font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {top10.map((c: Company) => (
                  <tr key={c.id} className="border-b border-term-border/50 hover:bg-term-s2 transition-colors">
                    <td className="px-4 py-2.5"><TierChip tier={c.icp_tier} /></td>
                    <td className="px-4 py-2.5 text-sm text-term-text font-semibold">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{c.domain || "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-sm font-black tabular-nums text-term-text">{c.icp_score ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{c.country || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
