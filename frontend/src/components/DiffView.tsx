"use client"

import { useState, useCallback, useRef } from "react"
import { ChevronDown, ChevronRight, Sparkles, X, ArrowRight, Loader2, CheckSquare } from "lucide-react"
import { analyzeResults, migrateContacts, type GfsDiff, type SearchRecord } from "@/lib/api"
import { useQueryClient } from "@tanstack/react-query"

// ── Helpers ───────────────────────────────────────────────────────────────────

const SKIP = new Set(["id", "search_id"])

function domainKey(row: Record<string, unknown>) {
  return (row.domain as string) ?? ""
}

function fieldDiffs(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => !SKIP.has(k))
  return keys.map(k => ({ key: k, before: before[k], after: after[k], changed: before[k] !== after[k] }))
}

function fmt(v: unknown): string {
  if (v == null) return "—"
  if (Array.isArray(v)) return v.join(", ")
  return String(v)
}

// Parse domains from LLM output "## MIGRATE NOW" section
function parseMigrateDomains(text: string): string[] {
  const lines = text.split("\n")
  let active = false
  const out: string[] = []
  for (const line of lines) {
    if (line.includes("MIGRATE NOW")) { active = true; continue }
    if (active && line.startsWith("##")) break
    if (active) {
      const m = line.match(/✓\s*([\w.-]+\.[a-z]{2,})/i)
      if (m) out.push(m[1].toLowerCase())
    }
  }
  return out
}

// ── LLM Analysis panel ────────────────────────────────────────────────────────

function LLMPanel({
  rows_a, rows_b, context, onClose, onApplyDomains,
}: {
  rows_a: Record<string, unknown>[]
  rows_b: Record<string, unknown>[]
  context: string
  onClose: () => void
  onApplyDomains: (domains: string[]) => void
}) {
  const [text, setText] = useState("")
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const started = useRef(false)

  const run = useCallback(async () => {
    if (started.current) return
    started.current = true
    setLoading(true)
    try {
      const res = await analyzeResults(rows_a, rows_b, context)
      if (!res.body) return
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ""
      while (true) {
        const { done: d, value } = await reader.read()
        if (d) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split("\n")
        buf = lines.pop() ?? ""
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue
          const payload = line.slice(6)
          if (payload === "[DONE]") { setDone(true); break }
          try {
            const { chunk, error } = JSON.parse(payload)
            if (error) { setText(p => p + `\n[error: ${error}]`); break }
            if (chunk) setText(p => p + chunk)
          } catch {}
        }
      }
    } finally {
      setLoading(false)
      setDone(true)
    }
  }, [rows_a, rows_b, context])

  // Auto-start
  if (!started.current) run()

  // Format text into sections
  function renderText() {
    if (!text) return null
    return text.split(/(##\s+[A-Z ]+)/g).map((seg, i) => {
      if (/^##\s+/.test(seg)) {
        const label = seg.replace(/^##\s+/, "")
        const color =
          label.includes("TOP PICKS") ? "text-term-yellow" :
          label.includes("MIGRATE") ? "text-term-green" :
          label.includes("SIGNALS") ? "text-term-blue" :
          "text-term-purple"
        return (
          <div key={i} className={`font-black text-[10px] uppercase tracking-widest mt-4 mb-1 ${color}`}>
            ── {label} ──
          </div>
        )
      }
      return (
        <div key={i} className="text-[11px] text-term-text leading-relaxed whitespace-pre-wrap">
          {seg}
        </div>
      )
    })
  }

  const recommended = parseMigrateDomains(text)

  return (
    <div className="w-[340px] shrink-0 border-l-2 border-term-purple/40 bg-term-surface flex flex-col
      animate-in slide-in-from-right-4 duration-200">
      {/* Panel header */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-term-purple/20 bg-term-purple/5">
        <Sparkles className="w-3.5 h-3.5 text-term-purple shrink-0" />
        <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-purple flex-1">
          AI Analysis
        </span>
        {loading && <Loader2 className="w-3 h-3 text-term-purple animate-spin" />}
        <button onClick={onClose} className="text-term-dim hover:text-term-muted ml-1">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Streaming content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 font-mono">
        {!text && loading && (
          <div className="flex items-center gap-2 text-term-dim text-[10px] mt-4">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Analyzing…
          </div>
        )}
        {renderText()}
        {loading && text && (
          <span className="inline-block w-1.5 h-3 bg-term-purple animate-pulse ml-0.5" />
        )}
      </div>

      {/* Footer — apply recommendations */}
      {done && recommended.length > 0 && (
        <div className="border-t border-term-purple/20 px-4 py-3 bg-term-purple/5">
          <button
            onClick={() => onApplyDomains(recommended)}
            className="w-full flex items-center justify-center gap-2 font-mono text-[9px] font-black
              uppercase tracking-widest text-term-purple border-2 border-term-purple/40
              hover:bg-term-purple/10 py-2 transition-colors"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            Apply {recommended.length} recommendation{recommended.length !== 1 ? "s" : ""}
          </button>
        </div>
      )}
    </div>
  )
}

// ── Diff row types ────────────────────────────────────────────────────────────

function AddedRow({ row, checked, onToggle, expanded, onExpand }: {
  row: Record<string, unknown>, checked: boolean, onToggle: () => void,
  expanded: boolean, onExpand: () => void,
}) {
  const cols = Object.keys(row).filter(k => !SKIP.has(k))
  return (
    <>
      <tr className="border-b border-term-green/20 bg-term-green/5 hover:bg-term-green/10 transition-colors cursor-pointer"
        onClick={onExpand}>
        <td className="pl-3 pr-1 py-2 w-5 text-term-green font-black text-[11px]" onClick={e => { e.stopPropagation(); onToggle() }}>
          <input type="checkbox" checked={checked} onChange={onToggle}
            className="accent-green-500 cursor-pointer" onClick={e => e.stopPropagation()} />
        </td>
        <td className="px-1 py-2 w-4 text-term-green font-black text-[12px] select-none">+</td>
        <td className="px-2 py-2 font-mono text-[11px] text-term-green font-bold">
          {row.domain as string || "—"}
        </td>
        <td className="px-2 py-2 text-[11px] text-term-text font-semibold">{row.name as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted tabular-nums">{row.employee_count as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{row.funding_stage as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{row.technologies as string || "—"}</td>
        <td className="px-1 pr-3">
          {expanded ? <ChevronDown className="w-3 h-3 text-term-dim" /> : <ChevronRight className="w-3 h-3 text-term-dim" />}
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-term-green/20 bg-term-green/5">
          <td colSpan={2} />
          <td colSpan={6} className="px-4 py-2">
            <div className="grid grid-cols-2 gap-x-6 gap-y-0.5">
              {cols.map(k => {
                const v = fmt(row[k])
                return (
                  <div key={k} className="flex gap-2 text-[10px]">
                    <span className="text-term-dim w-28 shrink-0">{k}</span>
                    <span className={v === "—" ? "text-term-red/60" : "text-term-green"}>{v}</span>
                  </div>
                )
              })}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function RemovedRow({ row, expanded, onExpand }: {
  row: Record<string, unknown>, expanded: boolean, onExpand: () => void
}) {
  const cols = Object.keys(row).filter(k => !SKIP.has(k))
  return (
    <>
      <tr className="border-b border-term-red/20 bg-term-red/5 hover:bg-term-red/10 transition-colors cursor-pointer opacity-70"
        onClick={onExpand}>
        <td className="pl-3 pr-1 py-2 w-5" />
        <td className="px-1 py-2 w-4 text-term-red font-black text-[12px] select-none">−</td>
        <td className="px-2 py-2 font-mono text-[11px] text-term-red font-bold line-through">
          {row.domain as string || "—"}
        </td>
        <td className="px-2 py-2 text-[11px] text-term-muted line-through">{row.name as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted tabular-nums">{row.employee_count as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{row.funding_stage as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{row.technologies as string || "—"}</td>
        <td className="px-1 pr-3">
          {expanded ? <ChevronDown className="w-3 h-3 text-term-dim" /> : <ChevronRight className="w-3 h-3 text-term-dim" />}
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-term-red/20 bg-term-red/5">
          <td colSpan={2} />
          <td colSpan={6} className="px-4 py-2">
            <div className="grid grid-cols-2 gap-x-6 gap-y-0.5">
              {cols.map(k => (
                <div key={k} className="flex gap-2 text-[10px]">
                  <span className="text-term-dim w-28 shrink-0">{k}</span>
                  <span className="text-term-red line-through">{fmt(row[k])}</span>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function ChangedRow({ before, after, checked, onToggle, expanded, onExpand }: {
  before: Record<string, unknown>, after: Record<string, unknown>,
  checked: boolean, onToggle: () => void, expanded: boolean, onExpand: () => void,
}) {
  const diffs = fieldDiffs(before, after)
  const changedFields = diffs.filter(d => d.changed)
  return (
    <>
      <tr className="border-b border-term-amber/20 bg-term-amber/5 hover:bg-term-amber/10 transition-colors cursor-pointer"
        onClick={onExpand}>
        <td className="pl-3 pr-1 py-2 w-5" onClick={e => { e.stopPropagation(); onToggle() }}>
          <input type="checkbox" checked={checked} onChange={onToggle}
            className="accent-amber-500 cursor-pointer" onClick={e => e.stopPropagation()} />
        </td>
        <td className="px-1 py-2 w-4 text-term-amber font-black text-[12px] select-none">~</td>
        <td className="px-2 py-2 font-mono text-[11px] text-term-amber font-bold">
          {after.domain as string || "—"}
        </td>
        <td className="px-2 py-2 text-[11px] text-term-text font-semibold">{after.name as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted tabular-nums">{after.employee_count as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{after.funding_stage as string || "—"}</td>
        <td className="px-2 py-2 text-[10px] text-term-muted">{after.technologies as string || "—"}</td>
        <td className="px-1 pr-3">
          <div className="flex items-center gap-1">
            <span className="font-mono text-[8px] text-term-amber">{changedFields.length} change{changedFields.length !== 1 ? "s" : ""}</span>
            {expanded ? <ChevronDown className="w-3 h-3 text-term-dim" /> : <ChevronRight className="w-3 h-3 text-term-dim" />}
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-term-amber/20 bg-term-amber/5">
          <td colSpan={2} />
          <td colSpan={6} className="px-4 py-2">
            <div className="space-y-0.5">
              {diffs.map(d => (
                <div key={d.key} className={`flex gap-2 text-[10px] ${d.changed ? "" : "opacity-40"}`}>
                  <span className="text-term-dim w-28 shrink-0">{d.key}</span>
                  {d.changed ? (
                    <span>
                      <span className="text-term-red line-through">{fmt(d.before)}</span>
                      <span className="text-term-dim mx-1.5">→</span>
                      <span className={fmt(d.after) === "—" ? "text-term-red/60" : "text-term-green"}>{fmt(d.after)}</span>
                    </span>
                  ) : (
                    <span className={fmt(d.after) === "—" ? "text-term-red/40" : "text-term-muted"}>{fmt(d.after)}</span>
                  )}
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

// ── Main DiffView ─────────────────────────────────────────────────────────────

export function DiffView({
  diff,
  searchA,
  searchB,
  onBack,
}: {
  diff: GfsDiff
  searchA: SearchRecord
  searchB: SearchRecord
  onBack: () => void
}) {
  const qc = useQueryClient()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [showUnchanged, setShowUnchanged] = useState(false)
  const [showAI, setShowAI] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [migrateResult, setMigrateResult] = useState<{ migrated: number; total: number } | null>(null)

  function toggleCheck(domain: string) {
    setChecked(prev => { const n = new Set(prev); n.has(domain) ? n.delete(domain) : n.add(domain); return n })
  }
  function toggleExpand(domain: string) {
    setExpanded(prev => { const n = new Set(prev); n.has(domain) ? n.delete(domain) : n.add(domain); return n })
  }
  function applyDomains(domains: string[]) {
    setChecked(prev => {
      const n = new Set(prev)
      domains.forEach(d => n.add(d))
      return n
    })
  }

  // Collect all rows from the "after" side for AI analysis
  const rows_a = diff.added as Record<string, unknown>[]
  const rows_b = [
    ...diff.changed.map(c => c.after as Record<string, unknown>),
    ...diff.unchanged as Record<string, unknown>[],
  ]

  // Columns for table header
  const tableHead = (
    <thead className="sticky top-0 z-10">
      <tr className="bg-term-s2 border-b border-term-border">
        <th className="w-5" />
        <th className="w-4" />
        <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-yellow">domain</th>
        <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">company</th>
        <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">emp</th>
        <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">stage</th>
        <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">tech</th>
        <th className="w-20" />
      </tr>
    </thead>
  )

  async function handleMigrate() {
    if (checked.size === 0) return
    setMigrating(true)
    try {
      // Determine which columns exist across added + changed rows
      const allRows = [
        ...diff.added as Record<string, unknown>[],
        ...diff.changed.map(c => c.after as Record<string, unknown>),
      ]
      const cols = [...new Set(allRows.flatMap(r => Object.keys(r)))].filter(k => !SKIP.has(k))
      const result = await migrateContacts(searchB.id, Array.from(checked), cols)
      setMigrateResult({ migrated: result.migrated, total: result.contacts_total })
      qc.invalidateQueries({ queryKey: ["contacts"] })
    } finally {
      setMigrating(false)
    }
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main diff area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-term-border bg-term-s2 shrink-0">
          <button onClick={onBack}
            className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted hover:text-term-text">
            ← back
          </button>
          <span className="text-term-dim">|</span>
          <span className="font-mono text-[10px] text-term-yellow font-bold">
            {searchA.gfs_commit_hash?.slice(0, 7) ?? "???"}
          </span>
          <span className="text-term-dim font-mono text-[10px]">↔</span>
          <span className="font-mono text-[10px] text-term-yellow font-bold">
            {searchB.gfs_commit_hash?.slice(0, 7) ?? "???"}
          </span>
          <div className="flex-1" />
          {/* Stat pills */}
          <span className="font-mono text-[10px] text-term-green">+{diff.summary.added}</span>
          <span className="font-mono text-[10px] text-term-red">−{diff.summary.removed}</span>
          <span className="font-mono text-[10px] text-term-amber">~{diff.summary.changed}</span>
          <span className="font-mono text-[10px] text-term-dim">{diff.summary.unchanged} unchanged</span>
          <button
            onClick={() => setShowAI(!showAI)}
            className={`flex items-center gap-1.5 font-mono text-[9px] font-black uppercase tracking-widest px-3 py-1.5 border transition-colors
              ${showAI
                ? "bg-term-purple/20 border-term-purple/50 text-term-purple"
                : "border-term-border text-term-muted hover:text-term-purple hover:border-term-purple/40"
              }`}
          >
            <Sparkles className="w-3 h-3" />
            Analyze with AI
          </button>
        </div>

        {/* Schema changes banner */}
        {(() => {
          const sc = diff.schema_changes as { added_columns?: string[]; removed_columns?: string[] } | null
          if (!sc || (!sc.added_columns?.length && !sc.removed_columns?.length)) return null
          return (
            <div className="flex gap-4 px-4 py-2 border-b border-term-border bg-term-s3 text-[10px] font-mono shrink-0">
              <span className="text-term-dim uppercase tracking-widest text-[9px] font-black">schema:</span>
              {sc.added_columns?.map(c => <span key={c} className="text-term-green">+{c}</span>)}
              {sc.removed_columns?.map(c => <span key={c} className="text-term-red">−{c}</span>)}
            </div>
          )
        })()}

        {/* Table */}
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse font-mono text-xs">
            {tableHead}
            <tbody>
              {/* Added */}
              {diff.added.length > 0 && (
                <>
                  <tr className="bg-term-s3">
                    <td colSpan={8} className="px-4 py-1.5">
                      <span className="font-black text-[9px] uppercase tracking-widest text-term-green">
                        ── added ({diff.added.length}) ──
                      </span>
                    </td>
                  </tr>
                  {(diff.added as Record<string, unknown>[]).map(row => (
                    <AddedRow key={domainKey(row)}
                      row={row}
                      checked={checked.has(domainKey(row))}
                      onToggle={() => toggleCheck(domainKey(row))}
                      expanded={expanded.has(domainKey(row))}
                      onExpand={() => toggleExpand(domainKey(row))}
                    />
                  ))}
                </>
              )}

              {/* Changed */}
              {diff.changed.length > 0 && (
                <>
                  <tr className="bg-term-s3">
                    <td colSpan={8} className="px-4 py-1.5">
                      <span className="font-black text-[9px] uppercase tracking-widest text-term-amber">
                        ── changed ({diff.changed.length}) ──
                      </span>
                    </td>
                  </tr>
                  {diff.changed.map(({ before, after }) => {
                    const d = domainKey(after as Record<string, unknown>)
                    return (
                      <ChangedRow key={d}
                        before={before as Record<string, unknown>}
                        after={after as Record<string, unknown>}
                        checked={checked.has(d)}
                        onToggle={() => toggleCheck(d)}
                        expanded={expanded.has(d)}
                        onExpand={() => toggleExpand(d)}
                      />
                    )
                  })}
                </>
              )}

              {/* Removed */}
              {diff.removed.length > 0 && (
                <>
                  <tr className="bg-term-s3">
                    <td colSpan={8} className="px-4 py-1.5">
                      <span className="font-black text-[9px] uppercase tracking-widest text-term-red">
                        ── removed ({diff.removed.length}) ──
                      </span>
                    </td>
                  </tr>
                  {(diff.removed as Record<string, unknown>[]).map(row => (
                    <RemovedRow key={domainKey(row)}
                      row={row}
                      expanded={expanded.has(domainKey(row))}
                      onExpand={() => toggleExpand(domainKey(row))}
                    />
                  ))}
                </>
              )}

              {/* Unchanged (collapsed by default) */}
              {diff.unchanged.length > 0 && (
                <>
                  <tr className="bg-term-s3 cursor-pointer hover:bg-term-b2/20"
                    onClick={() => setShowUnchanged(!showUnchanged)}>
                    <td colSpan={8} className="px-4 py-1.5">
                      <span className="font-black text-[9px] uppercase tracking-widest text-term-dim flex items-center gap-1">
                        {showUnchanged ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        unchanged ({diff.unchanged.length})
                      </span>
                    </td>
                  </tr>
                  {showUnchanged && (diff.unchanged as Record<string, unknown>[]).map(row => (
                    <tr key={domainKey(row)} className="border-b border-term-border opacity-40">
                      <td className="pl-3 pr-1 py-1.5 w-5" />
                      <td className="px-1 py-1.5 w-4 text-term-dim text-[12px]"> </td>
                      <td className="px-2 py-1.5 font-mono text-[11px] text-term-muted">{row.domain as string}</td>
                      <td className="px-2 py-1.5 text-[11px] text-term-dim">{row.name as string}</td>
                      <td className="px-2 py-1.5 text-[10px] text-term-dim">{row.employee_count as string}</td>
                      <td className="px-2 py-1.5 text-[10px] text-term-dim">{row.funding_stage as string}</td>
                      <td className="px-2 py-1.5 text-[10px] text-term-dim">{row.technologies as string}</td>
                      <td />
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* Sticky footer */}
        {checked.size > 0 && (
          <div className="border-t border-term-border bg-term-s2 px-4 py-3 flex items-center gap-3 shrink-0">
            <span className="font-mono text-[10px] text-term-muted">
              {checked.size} selected
            </span>
            <div className="flex-1" />
            {migrateResult ? (
              <span className="font-mono text-[10px] text-term-green font-black">
                ✓ {migrateResult.migrated} migrated · {migrateResult.total} total contacts
              </span>
            ) : (
              <button
                onClick={handleMigrate}
                disabled={migrating}
                className="flex items-center gap-2 btn-cta px-4 py-2 disabled:opacity-40"
              >
                {migrating
                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  : <ArrowRight className="w-3.5 h-3.5" />}
                {migrating ? "Migrating…" : `Migrate ${checked.size} →`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* AI panel */}
      {showAI && (
        <LLMPanel
          rows_a={rows_a}
          rows_b={rows_b}
          context={`Comparing search "${searchA.intent}" vs "${searchB.intent}". Identify the best new contacts to migrate.`}
          onClose={() => setShowAI(false)}
          onApplyDomains={applyDomains}
        />
      )}
    </div>
  )
}
