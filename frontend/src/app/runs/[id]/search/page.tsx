"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getRun, buildQuery, updateQuery, searchRun, Company, SearchResult } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import { Search, Wand2, ArrowRight } from "lucide-react"

export default function SearchPage() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: run, isLoading } = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId) })

  const [query, setQuery]                     = useState("")
  const [isBuildingQuery, setIsBuildingQuery] = useState(false)
  const [isSaving, setIsSaving]               = useState(false)
  const [isSearching, setIsSearching]         = useState(false)
  const [companies, setCompanies]             = useState<Company[]>([])
  const [dedupSummary, setDedupSummary]       = useState<SearchResult["summary"] | null>(null)
  const [searchDone, setSearchDone]           = useState(false)
  const [error, setError]                     = useState<string | null>(null)

  useEffect(() => {
    if (run?.linkup_query && !query) setQuery(run.linkup_query)
    if (["searched","deduped","scored","exported"].includes(run?.status || "")) setSearchDone(true)
  }, [run])

  async function handleBuildQuery() {
    setIsBuildingQuery(true); setError(null)
    try { const res = await buildQuery(runId); setQuery(res.linkup_query); queryClient.invalidateQueries({ queryKey: ["run", runId] }) }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to build query") }
    finally { setIsBuildingQuery(false) }
  }

  async function handleSearch() {
    if (!query.trim()) return
    setIsSaving(true)
    try { await updateQuery(runId, query) } catch { /* ignore */ } finally { setIsSaving(false) }
    setIsSearching(true); setError(null)
    try {
      const result = await searchRun(runId)
      setCompanies(result.companies); setDedupSummary(result.summary); setSearchDone(true)
      queryClient.invalidateQueries({ queryKey: ["run", runId] })
    } catch (err) { setError(err instanceof Error ? err.message : "Search failed") }
    finally { setIsSearching(false) }
  }

  if (isLoading) return (
    <div className="flex items-center justify-center h-40">
      <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">loading…</span>
    </div>
  )

  const statusOrder = ["draft","challenged","searched","deduped","scored","exported"]
  const completedSteps = statusOrder.indexOf(run?.status || "draft") >= 1 ? [1, 2] : []

  return (
    <div className="max-w-3xl mx-auto">
      <StepIndicator currentStep={3} completedSteps={completedSteps} />

      {/* Query builder */}
      <div className="bg-term-surface border-2 border-term-border p-5 mb-4">
        <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1">
          // linkup search query
        </p>
        <p className="font-mono text-[10px] text-term-dim mb-4">
          Edit or auto-build from your refined hypothesis.
        </p>

        <textarea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="French SaaS companies 150–700 employees PostgreSQL GitHub Actions Kubernetes 2024"
          rows={3}
          className="w-full bg-term-bg border-2 border-term-border hover:border-term-b2 focus:border-term-yellow
            text-term-text placeholder:text-term-dim font-mono text-xs font-semibold
            px-4 py-3 focus:outline-none transition-colors resize-none mb-3"
        />

        <div className="flex gap-2 flex-wrap">
          <button
            onClick={handleBuildQuery}
            disabled={isBuildingQuery}
            className="flex items-center gap-2
              font-mono text-[9px] font-black uppercase tracking-widest
              bg-term-s3 hover:bg-term-b2 border-2 border-term-border
              text-term-muted hover:text-term-text px-3 py-2 transition-colors disabled:opacity-40"
          >
            {isBuildingQuery
              ? <span className="animate-pulse">building…</span>
              : <><Wand2 className="w-3.5 h-3.5" />auto-build</>
            }
          </button>

          <button
            onClick={handleSearch}
            disabled={isSearching || !query.trim()}
            className="flex items-center gap-2 ml-auto
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-4 py-2"
          >
            {isSearching
              ? <span className="animate-pulse">searching linkup…</span>
              : <><Search className="w-3.5 h-3.5" />run search</>
            }
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-3 mb-4
          font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
          error: {error}
        </div>
      )}

      {/* Results preview */}
      {searchDone && companies.length > 0 && (
        <div className="bg-term-surface border-2 border-term-border overflow-hidden mb-4">
          <div className="px-5 py-3 border-b-2 border-term-border flex items-center justify-between">
            <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-text">
              {companies.length} companies found
            </span>
            {dedupSummary && (
              <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
                <span className="text-term-green">{dedupSummary.new} new</span>
                {" / "}
                <span className="text-term-amber">{dedupSummary.already_known} known</span>
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b-2 border-term-border">
                  {["company","domain","country","technologies"].map(h => (
                    <th key={h} className="px-4 py-2.5 text-left font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {companies.slice(0, 10).map((c) => (
                  <tr key={c.id} className="border-b border-term-border/50 hover:bg-term-s2 transition-colors">
                    <td className="px-4 py-2.5 text-sm text-term-text font-semibold">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{c.domain || "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{c.country || "—"}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex gap-1 flex-wrap">
                        {(c.technologies || []).slice(0, 3).map((t) => (
                          <span key={t} className="font-mono text-[9px] font-black uppercase tracking-widest text-term-blue bg-term-blue/10 border border-term-blue/20 px-1.5 py-0.5">{t}</span>
                        ))}
                        {(c.technologies || []).length > 3 && (
                          <span className="font-mono text-[9px] text-term-dim">+{(c.technologies || []).length - 3}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {searchDone && (
        <div className="flex justify-end">
          <button
            onClick={() => router.push(`/runs/${runId}/dedup`)}
            className="flex items-center gap-2
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-5 py-2.5"
          >
            next: dedup <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  )
}
