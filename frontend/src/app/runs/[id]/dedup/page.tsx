"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getRun, dedupRun, getCompanies, Company } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import { ArrowRight, RefreshCw } from "lucide-react"

function StatusChip({ status }: { status: string }) {
  if (status === "new") return (
    <span className="inline-flex items-center h-5 px-2 border border-term-green/40 bg-term-green/10
      font-mono text-[9px] font-black uppercase tracking-widest leading-none text-term-green">
      new
    </span>
  )
  if (status === "re_engaged") return (
    <span className="inline-flex items-center h-5 px-2 border border-term-blue/40 bg-term-blue/10
      font-mono text-[9px] font-black uppercase tracking-widest leading-none text-term-blue">
      re-engaged
    </span>
  )
  return (
    <span className="inline-flex items-center h-5 px-2 border border-term-amber/40 bg-term-amber/10
      font-mono text-[9px] font-black uppercase tracking-widest leading-none text-term-amber">
      known
    </span>
  )
}

export default function DedupPage() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: run } = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId) })

  const [isRunning, setIsRunning] = useState(false)
  const [dedupDone, setDedupDone] = useState(false)
  const [summary, setSummary]     = useState<{ new: number; already_known: number } | null>(null)
  const [companies, setCompanies] = useState<Company[]>([])
  const [error, setError]         = useState<string | null>(null)

  useEffect(() => {
    if (!run) return
    if (run.status === "searched" && !dedupDone && !isRunning) handleDedup()
    if (["deduped","scored","exported"].includes(run.status)) { setDedupDone(true); loadCompanies() }
  }, [run])

  async function loadCompanies() {
    try {
      const data = await getCompanies(runId, true)
      setCompanies(data)
      setSummary({
        new: data.filter(c => c.dedup_status === "new").length,
        already_known: data.filter(c => c.dedup_status === "already_known").length,
      })
    } catch { /* ignore */ }
  }

  async function handleDedup() {
    setIsRunning(true); setError(null)
    try {
      const res = await dedupRun(runId)
      setSummary(res); setDedupDone(true)
      queryClient.invalidateQueries({ queryKey: ["run", runId] })
      await loadCompanies()
    } catch (err) { setError(err instanceof Error ? err.message : "Dedup failed") }
    finally { setIsRunning(false) }
  }

  const completedSteps = ["searched","deduped","scored","exported"].includes(run?.status || "") ? [1,2,3] : []

  return (
    <div className="max-w-4xl mx-auto">
      <StepIndicator currentStep={4} completedSteps={completedSteps} />

      <div className="flex items-center justify-between mb-4">
        <div>
          <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">$ </span>
          <span className="font-mono text-sm font-black uppercase tracking-wider text-term-text">dedup --check-all-runs</span>
        </div>
        {!isRunning && !dedupDone && (
          <button onClick={handleDedup}
            className="flex items-center gap-2
              font-mono text-[9px] font-black uppercase tracking-widest
              bg-term-s3 hover:bg-term-b2 border-2 border-term-border
              text-term-muted hover:text-term-text px-3 py-2 transition-colors">
            <RefreshCw className="w-3.5 h-3.5" />run dedup
          </button>
        )}
      </div>

      {isRunning && (
        <div className="bg-term-surface border-2 border-term-border p-8 text-center mb-4">
          <p className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">
            checking for duplicates across all runs…
          </p>
        </div>
      )}

      {error && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-3 mb-4
          font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
          error: {error}
        </div>
      )}

      {/* Stats */}
      {dedupDone && summary && (
        <div className="grid grid-cols-2 gap-3 mb-5">
          <div className="bg-term-surface border-2 border-term-green/30 p-5">
            <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-green mb-1">net-new</p>
            <p className="font-mono text-3xl font-black tabular-nums text-term-green">{summary.new}</p>
            <p className="font-mono text-[9px] uppercase tracking-widest text-term-muted mt-1">ready for outreach</p>
          </div>
          <div className="bg-term-surface border-2 border-term-amber/30 p-5">
            <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-amber mb-1">already known</p>
            <p className="font-mono text-3xl font-black tabular-nums text-term-amber">{summary.already_known}</p>
            <p className="font-mono text-[9px] uppercase tracking-widest text-term-muted mt-1">in your database</p>
          </div>
        </div>
      )}

      {/* Table */}
      {dedupDone && companies.length > 0 && (
        <div className="bg-term-surface border-2 border-term-border overflow-hidden mb-5">
          <div className="px-5 py-3 border-b-2 border-term-border">
            <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
              all companies ({companies.length})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b-2 border-term-border">
                  {["company","domain","employees","technologies","status","first seen"].map(h => (
                    <th key={h} className="px-4 py-2.5 text-left font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {companies.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-b border-term-border/50 hover:bg-term-s2 transition-colors ${
                      c.dedup_status === "new"           ? "border-l-2 border-l-term-green" :
                      c.dedup_status === "already_known" ? "border-l-2 border-l-term-amber" : ""
                    }`}
                  >
                    <td className="px-4 py-2.5 text-sm text-term-text font-semibold">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{c.domain || "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted tabular-nums">{c.employee_count || "—"}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex gap-1 flex-wrap">
                        {(c.technologies || []).slice(0, 3).map(t => (
                          <span key={t} className="font-mono text-[9px] font-black uppercase tracking-widest text-term-blue bg-term-blue/10 border border-term-blue/20 px-1.5 py-0.5">{t}</span>
                        ))}
                        {(c.technologies || []).length > 3 && (
                          <span className="font-mono text-[9px] text-term-dim">+{(c.technologies || []).length - 3}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5"><StatusChip status={c.dedup_status} /></td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">
                      {c.first_seen_run_id ? `run #${c.first_seen_run_id}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {dedupDone && (
        <div className="flex justify-end">
          <button
            onClick={() => router.push(`/runs/${runId}/scoring`)}
            className="flex items-center gap-2
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-5 py-2.5"
          >
            next: icp scoring <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  )
}
