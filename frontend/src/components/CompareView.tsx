"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  ChevronDown, ChevronRight, Loader2, Sparkles,
  Play, Copy, CheckCircle, XCircle, AlertCircle,
} from "lucide-react"
import {
  getStaticSchema, getSearchResults, generateMigrationScript, migrateContacts,
  type SearchRecord, type Contact, type StaticColumn, type SearchResults,
} from "@/lib/api"

// ── Constants ─────────────────────────────────────────────────────────────────

const SYSTEM_COLS = new Set(["id", "search_id", "migrated_at", "created_at", "first_seen_search_id"])
const INTERNAL_STATIC = new Set(["id", "extra_fields", "first_seen_search_id", "migrated_at", "created_at", "linkedin_url"])

type RowStatus = "new" | "changed" | "unchanged"

interface DiffRow {
  row: Record<string, unknown>
  status: RowStatus
  changedFields: string[]
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function val(v: unknown): string {
  if (v == null || v === "None") return ""
  if (Array.isArray(v)) return v.join(", ")
  return String(v)
}

function statusColor(s: RowStatus) {
  return s === "new" ? "border-l-term-green bg-term-green/5"
    : s === "changed" ? "border-l-term-amber bg-term-amber/5"
    : "border-l-transparent opacity-40"
}

function statusPrefix(s: RowStatus) {
  return s === "new" ? "+" : s === "changed" ? "~" : "="
}

function statusTextColor(s: RowStatus) {
  return s === "new" ? "text-term-green" : s === "changed" ? "text-term-amber" : "text-term-dim"
}

// ── Schema panel ──────────────────────────────────────────────────────────────

function SchemaPanel({
  staticSchema, searchCols, newCols, selectedNewCols, onToggleCol,
}: {
  staticSchema: StaticColumn[]
  searchCols: string[]
  newCols: string[]
  selectedNewCols: Set<string>
  onToggleCol: (col: string) => void
}) {
  const staticColNames = staticSchema.map(c => c.column)
  const newColSet = new Set(newCols)
  const searchColSet = new Set(searchCols)
  const missingFromSearch = staticSchema
    .map(c => c.column)
    .filter(c => !INTERNAL_STATIC.has(c) && !searchColSet.has(c))

  return (
    <div className="grid grid-cols-2 gap-px bg-term-border border-2 border-term-border">
      {/* Static DB side */}
      <div className="bg-term-surface">
        <div className="px-4 py-2 bg-term-s2 border-b border-term-border">
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
            contacts (static db)
          </span>
        </div>
        <table className="w-full font-mono text-[10px]">
          <tbody>
            {staticSchema.filter(c => !INTERNAL_STATIC.has(c.column)).map(c => (
              <tr key={c.column} className="border-b border-term-border/40 hover:bg-term-s2">
                <td className="px-4 py-1.5 text-term-muted">{c.column}</td>
                <td className="px-2 py-1.5 text-term-dim text-right">{c.type}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Search results side */}
      <div className="bg-term-surface">
        <div className="px-4 py-2 bg-term-s2 border-b border-term-border">
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
            linkup search results
          </span>
        </div>
        <table className="w-full font-mono text-[10px]">
          <tbody>
            {searchCols.filter(c => !SYSTEM_COLS.has(c)).map(col => {
              const isNew = newColSet.has(col)
              return (
                <tr key={col}
                  className={`border-b border-term-border/40 ${isNew ? "bg-term-green/5 hover:bg-term-green/10" : "hover:bg-term-s2"}`}>
                  <td className="px-4 py-1.5">
                    <span className={isNew ? "text-term-green font-semibold" : "text-term-muted"}>{col}</span>
                  </td>
                  <td className="px-2 py-1.5 text-term-dim">text</td>
                  <td className="px-2 py-1.5 text-right">
                    {isNew && (
                      <label className="flex items-center justify-end gap-1.5 cursor-pointer">
                        <span className="text-[8px] font-black uppercase tracking-widest text-term-green">
                          + new
                        </span>
                        <input
                          type="checkbox"
                          checked={selectedNewCols.has(col)}
                          onChange={() => onToggleCol(col)}
                          className="accent-green-500"
                        />
                      </label>
                    )}
                  </td>
                </tr>
              )
            })}
            {missingFromSearch.map(col => (
              <tr key={`missing-${col}`} className="border-b border-term-border/40 bg-term-red/5">
                <td className="px-4 py-1.5">
                  <span className="text-term-red/70 line-through">{col}</span>
                </td>
                <td className="px-2 py-1.5 text-term-dim">text</td>
                <td className="px-2 py-1.5 text-right">
                  <span className="text-[8px] font-black uppercase tracking-widest text-term-red/60">− missing</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Data diff row ─────────────────────────────────────────────────────────────

function DataRow({
  item, checked, onToggle, searchCols,
}: {
  item: DiffRow
  checked: boolean
  onToggle: () => void
  searchCols: string[]
}) {
  const [open, setOpen] = useState(false)
  const selectable = item.status !== "unchanged"
  const cols = searchCols.filter(c => !SYSTEM_COLS.has(c))

  return (
    <>
      <tr
        className={`border-b border-term-border border-l-2 transition-colors cursor-pointer
          ${statusColor(item.status)}
          ${checked ? "ring-1 ring-inset ring-term-yellow/20" : ""}
        `}
        onClick={() => selectable ? setOpen(o => !o) : undefined}
      >
        {/* checkbox */}
        <td className="pl-3 pr-2 py-2 w-7" onClick={e => { e.stopPropagation(); if (selectable) onToggle() }}>
          {selectable && (
            <input
              type="checkbox" checked={checked} onChange={onToggle}
              className={`cursor-pointer ${item.status === "new" ? "accent-green-500" : "accent-amber-500"}`}
              onClick={e => e.stopPropagation()}
            />
          )}
        </td>

        {/* prefix */}
        <td className={`px-1 py-2 w-5 font-black text-[13px] select-none ${statusTextColor(item.status)}`}>
          {statusPrefix(item.status)}
        </td>

        {/* domain */}
        <td className={`px-2 py-2 font-mono text-[11px] font-bold whitespace-nowrap
          ${item.status === "new" ? "text-term-green" : item.status === "changed" ? "text-term-amber" : "text-term-dim"}`}>
          {val(item.row.domain)}
        </td>

        {/* name */}
        <td className="px-2 py-2 text-[11px] text-term-text font-semibold max-w-[180px] truncate">
          {val(item.row.name)}
        </td>

        {/* employees */}
        <td className="px-2 py-2 text-[10px] text-term-muted tabular-nums whitespace-nowrap">
          {val(item.row.employee_count) || "—"}
        </td>

        {/* funding */}
        <td className="px-2 py-2 text-[10px] text-term-muted whitespace-nowrap">
          {val(item.row.funding_stage) || "—"}
        </td>

        {/* status label */}
        <td className="px-3 py-2 text-right">
          {item.status === "new" && (
            <span className="font-mono text-[8px] font-black uppercase tracking-widest text-term-green bg-term-green/10 px-1.5 py-0.5">
              new
            </span>
          )}
          {item.status === "changed" && (
            <span className="font-mono text-[8px] font-black uppercase tracking-widest text-term-amber bg-term-amber/10 px-1.5 py-0.5">
              {item.changedFields.length} change{item.changedFields.length !== 1 ? "s" : ""}
            </span>
          )}
          {selectable && (
            open
              ? <ChevronDown className="inline w-3 h-3 text-term-dim ml-1" />
              : <ChevronRight className="inline w-3 h-3 text-term-dim ml-1" />
          )}
        </td>
      </tr>

      {/* Expanded field detail */}
      {open && selectable && (
        <tr className={`border-b border-term-border ${item.status === "new" ? "bg-term-green/5" : "bg-term-amber/5"}`}>
          <td colSpan={2} />
          <td colSpan={5} className="px-3 py-2">
            <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 font-mono text-[10px]">
              {cols.map(col => {
                const v = val(item.row[col])
                const isChanged = item.changedFields.includes(col)
                const isMissing = !v
                return (
                  <div key={col} className="flex gap-2">
                    <span className="text-term-dim w-24 shrink-0">{col}</span>
                    <span className={
                      isChanged ? "text-term-amber"
                      : isMissing ? "text-term-red/60"
                      : "text-term-muted"
                    }>
                      {v || "—"}
                    </span>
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

// ── SQL Script panel ──────────────────────────────────────────────────────────

function ScriptPanel({
  script, generating, onRun, running, result,
}: {
  script: string
  generating: boolean
  onRun: (sql: string) => void
  running: boolean
  result: { success: boolean; statements: number; message: string } | null
}) {
  const [edited, setEdited] = useState(script)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Sync when script updates from streaming
  useEffect(() => { setEdited(script) }, [script])

  function renderHighlighted(sql: string) {
    return sql.split("\n").map((line, i) => {
      const isComment = line.trim().startsWith("--")
      const isKeyword = /^(ALTER|INSERT|UPDATE|CREATE|BEGIN|COMMIT|ON|DO|SET|WHERE|VALUES|INTO|TABLE|COLUMN)/i.test(line.trim())
      return (
        <div key={i} className={
          isComment ? "text-term-dim" :
          isKeyword ? "text-term-yellow" :
          "text-term-text"
        }>
          {line || " "}
        </div>
      )
    })
  }

  return (
    <div className="border-2 border-term-border">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-2.5 bg-term-s2 border-b border-term-border">
        <Sparkles className="w-3.5 h-3.5 text-term-yellow" />
        <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-yellow flex-1">
          migration script
        </span>
        {generating && (
          <div className="flex items-center gap-1.5 text-term-dim font-mono text-[9px]">
            <Loader2 className="w-3 h-3 animate-spin" />
            generating…
          </div>
        )}
        {script && !generating && (
          <button
            onClick={() => navigator.clipboard.writeText(edited)}
            className="flex items-center gap-1 font-mono text-[9px] text-term-muted hover:text-term-text"
          >
            <Copy className="w-3 h-3" />copy
          </button>
        )}
      </div>

      {/* Code area */}
      <div className="relative">
        {/* Syntax-highlighted overlay (read display) */}
        <pre className={`px-4 py-3 font-mono text-[11px] leading-5 min-h-[200px] overflow-x-auto
          ${!script && !generating ? "text-term-dim" : ""}`}>
          {!script && !generating
            ? "// Script will appear here..."
            : renderHighlighted(edited)}
          {generating && (
            <span className="inline-block w-1.5 h-3.5 bg-term-yellow animate-pulse align-middle ml-0.5" />
          )}
        </pre>

        {/* Editable textarea (transparent, on top) */}
        {script && !generating && (
          <textarea
            ref={textareaRef}
            value={edited}
            onChange={e => setEdited(e.target.value)}
            className="absolute inset-0 w-full h-full px-4 py-3 font-mono text-[11px] leading-5
              bg-transparent text-transparent caret-term-yellow resize-none focus:outline-none
              selection:bg-term-yellow/20 overflow-x-auto"
            spellCheck={false}
          />
        )}
      </div>

      {/* Footer */}
      {(script || generating) && (
        <div className="flex items-center gap-3 px-4 py-2.5 border-t border-term-border bg-term-s2">
          {result ? (
            <div className="flex items-center gap-2 flex-1">
              {result.success
                ? <CheckCircle className="w-4 h-4 text-term-green" />
                : <XCircle className="w-4 h-4 text-term-red" />}
              <span className={`font-mono text-[10px] ${result.success ? "text-term-green" : "text-term-red"}`}>
                {result.message}
              </span>
            </div>
          ) : (
            <div className="flex-1 font-mono text-[9px] text-term-dim">
              {generating ? "AI is writing the migration…" : "Review the script above before running"}
            </div>
          )}

          <button
            onClick={() => onRun(edited)}
            disabled={!script || generating || running || !!result?.success}
            className="flex items-center gap-2 btn-cta px-4 py-2 disabled:opacity-40"
          >
            {running
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <Play className="w-3.5 h-3.5" />}
            {running ? "running…" : "run migration →"}
          </button>
        </div>
      )}
    </div>
  )
}

// ── Main CompareView ──────────────────────────────────────────────────────────

export function CompareView({
  searches,
  contacts,
}: {
  searches: SearchRecord[]
  contacts: Contact[]
}) {
  const qc = useQueryClient()
  const [selectedSearch, setSelectedSearch] = useState<SearchRecord | null>(null)
  const [staticSchema, setStaticSchema] = useState<StaticColumn[]>([])
  const [results, setResults] = useState<SearchResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedDomains, setSelectedDomains] = useState<Set<string>>(new Set())
  const [selectedNewCols, setSelectedNewCols] = useState<Set<string>>(new Set())

  const [script, setScript] = useState("")
  const [generating, setGenerating] = useState(false)
  const generatingRef = useRef(false)

  const [running, setRunning] = useState(false)
  const [migResult, setMigResult] = useState<{ success: boolean; statements: number; message: string } | null>(null)

  // Load static schema once
  useEffect(() => {
    getStaticSchema().then(setStaticSchema).catch(console.error)
  }, [])

  // Load search results when selected search changes
  useEffect(() => {
    if (!selectedSearch) { setResults(null); return }
    setLoading(true)
    setError(null)
    setScript("")
    setMigResult(null)
    setSelectedDomains(new Set())
    getSearchResults(selectedSearch.id)
      .then(r => {
        setResults(r)
        // Auto-select new + changed by default
        const contactDomains = new Set(contacts.map(c => c.domain))
        const newDomains = r.rows
          .map(row => row.domain as string)
          .filter(d => d && !contactDomains.has(d))
        setSelectedDomains(new Set(newDomains))
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [selectedSearch?.id])

  // Compute schema diff
  const staticColNames = new Set(staticSchema.map(c => c.column))
  const searchCols = results
    ? results.columns.filter(c => !SYSTEM_COLS.has(c))
    : []
  const newCols = searchCols.filter(c => !staticColNames.has(c))

  // Auto-select new columns when they first appear
  useEffect(() => {
    if (newCols.length > 0) {
      setSelectedNewCols(new Set(newCols))
    }
  }, [newCols.join(",")])

  // Compute data diff
  const contactsByDomain = new Map(contacts.map(c => [c.domain, c]))
  const diffRows: DiffRow[] = results
    ? results.rows.map(row => {
        const domain = row.domain as string
        if (!domain) return { row, status: "unchanged" as RowStatus, changedFields: [] }
        const existing = contactsByDomain.get(domain)
        if (!existing) return { row, status: "new" as RowStatus, changedFields: [] }
        const changed = searchCols.filter(col => {
          const sv = val(row[col])
          const existingAny = existing as unknown as Record<string, unknown>
          const ev = val(existingAny[col] ?? (existing.extra_fields ?? {})[col])
          return sv && sv !== ev
        })
        return { row, status: changed.length > 0 ? "changed" : "unchanged" as RowStatus, changedFields: changed }
      })
    : []

  const newCount     = diffRows.filter(r => r.status === "new").length
  const changedCount = diffRows.filter(r => r.status === "changed").length
  const unchangedCount = diffRows.filter(r => r.status === "unchanged").length

  function toggleDomain(domain: string) {
    setSelectedDomains(prev => {
      const n = new Set(prev)
      n.has(domain) ? n.delete(domain) : n.add(domain)
      return n
    })
  }

  function toggleNewCol(col: string) {
    setSelectedNewCols(prev => {
      const n = new Set(prev)
      n.has(col) ? n.delete(col) : n.add(col)
      return n
    })
  }

  function selectAll(status: RowStatus | "all") {
    const targets = status === "all"
      ? diffRows.filter(r => r.status !== "unchanged")
      : diffRows.filter(r => r.status === status)
    const domains = targets.map(r => r.row.domain as string).filter(Boolean)
    setSelectedDomains(new Set(domains))
  }

  const generateScript = useCallback(async () => {
    if (!selectedSearch || !results || generatingRef.current) return
    generatingRef.current = true
    setGenerating(true)
    setScript("")
    setMigResult(null)

    const selectedRows = results.rows.filter(r => selectedDomains.has(r.domain as string))

    try {
      const res = await generateMigrationScript(
        selectedSearch.id,
        Array.from(selectedDomains),
        Array.from(selectedNewCols),
        selectedRows,
        staticSchema,
      )
      if (!res.body) return
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split("\n")
        buf = lines.pop() ?? ""
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue
          const payload = line.slice(6)
          if (payload === "[DONE]") break
          try {
            const { chunk, error } = JSON.parse(payload)
            if (error) { setScript(p => p + `\n-- ERROR: ${error}`); break }
            if (chunk) setScript(p => p + chunk)
          } catch {}
        }
      }
    } finally {
      setGenerating(false)
      generatingRef.current = false
    }
  }, [selectedSearch, results, selectedDomains, selectedNewCols, staticSchema])

  async function runMigration(_sql: string) {
    if (!selectedSearch) return
    setRunning(true)
    try {
      const result = await migrateContacts(
        selectedSearch.id,
        Array.from(selectedDomains),
        searchCols,
      )
      setMigResult({
        success: true,
        statements: result.migrated,
        message: `${result.migrated} migrated · ${result.contacts_total} total contacts`,
      })
      qc.invalidateQueries({ queryKey: ["contacts"] })
      getStaticSchema().then(setStaticSchema)
    } catch (e) {
      setMigResult({
        success: false,
        statements: 0,
        message: e instanceof Error ? e.message : String(e),
      })
    } finally {
      setRunning(false)
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* Top bar: search selector */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-term-border bg-term-s2 shrink-0">
        <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
          compare static db ↔
        </span>
        <select
          value={selectedSearch?.id ?? ""}
          onChange={e => {
            const id = Number(e.target.value)
            setSelectedSearch(searches.find(s => s.id === id) ?? null)
          }}
          className="flex-1 max-w-md bg-term-surface border-2 border-term-border text-[11px] font-mono
            text-term-text px-3 py-1.5 focus:outline-none focus:border-term-yellow cursor-pointer"
        >
          <option value="">select a search…</option>
          {searches.map(s => (
            <option key={s.id} value={s.id}>
              #{s.id} · {s.intent.slice(0, 60)} · {s.result_count} results
            </option>
          ))}
        </select>

        {results && (
          <div className="flex items-center gap-3 font-mono text-[10px] shrink-0">
            <span className="text-term-green">+{newCount} new</span>
            <span className="text-term-amber">~{changedCount} changed</span>
            <span className="text-term-dim">{unchangedCount} existing</span>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">

        {!selectedSearch && (
          <div className="border-2 border-dashed border-term-border p-12 text-center font-mono text-[9px]
            text-term-dim uppercase tracking-widest">
            select a search above to begin comparison
          </div>
        )}

        {loading && (
          <div className="flex items-center gap-2 py-8 font-mono text-xs text-term-dim">
            <Loader2 className="w-4 h-4 animate-spin" />loading search results…
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 bg-term-red/10 border-2 border-term-red/30 px-3 py-2 font-mono text-xs text-term-red">
            <AlertCircle className="w-4 h-4 shrink-0" />{error}
          </div>
        )}

        {results && staticSchema.length > 0 && (
          <>
            {/* ── Section 1: Schema diff ── */}
            <section>
              <div className="flex items-center gap-2 mb-2">
                <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
                  schema diff
                </span>
                {newCols.length > 0 && (
                  <span className="font-mono text-[9px] font-black text-term-green bg-term-green/10 px-1.5 py-0.5">
                    +{newCols.length} new column{newCols.length !== 1 ? "s" : ""}
                  </span>
                )}
                {newCols.length === 0 && (
                  <span className="font-mono text-[9px] text-term-dim">no schema changes</span>
                )}
              </div>
              <SchemaPanel
                staticSchema={staticSchema}
                searchCols={searchCols}
                newCols={newCols}
                selectedNewCols={selectedNewCols}
                onToggleCol={toggleNewCol}
              />
            </section>

            {/* ── Section 2: Data diff ── */}
            <section>
              <div className="flex items-center gap-2 mb-2">
                <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
                  data diff
                </span>
                <div className="flex-1" />
                {/* Quick-select buttons */}
                <button onClick={() => selectAll("new")}
                  className="font-mono text-[9px] text-term-green hover:underline">
                  select all new
                </button>
                <span className="text-term-dim">·</span>
                <button onClick={() => selectAll("all")}
                  className="font-mono text-[9px] text-term-muted hover:underline">
                  select all changed
                </button>
                <span className="text-term-dim">·</span>
                <button onClick={() => setSelectedDomains(new Set())}
                  className="font-mono text-[9px] text-term-dim hover:underline">
                  clear
                </button>
              </div>

              <div className="border-2 border-term-border overflow-hidden">
                <table className="w-full border-collapse font-mono text-xs">
                  <thead>
                    <tr className="bg-term-s2 border-b border-term-border">
                      <th className="w-7" />
                      <th className="w-5" />
                      <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-yellow">domain</th>
                      <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">company</th>
                      <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">emp</th>
                      <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">stage</th>
                      <th className="px-2 py-2 text-right w-28" />
                    </tr>
                  </thead>
                  <tbody>
                    {/* New rows first */}
                    {diffRows.filter(r => r.status === "new").map((item, i) => (
                      <DataRow key={i} item={item}
                        checked={selectedDomains.has(item.row.domain as string)}
                        onToggle={() => toggleDomain(item.row.domain as string)}
                        searchCols={searchCols}
                      />
                    ))}
                    {/* Changed rows */}
                    {diffRows.filter(r => r.status === "changed").map((item, i) => (
                      <DataRow key={i} item={item}
                        checked={selectedDomains.has(item.row.domain as string)}
                        onToggle={() => toggleDomain(item.row.domain as string)}
                        searchCols={searchCols}
                      />
                    ))}
                    {/* Unchanged rows (at the bottom, greyed) */}
                    {diffRows.filter(r => r.status === "unchanged").map((item, i) => (
                      <DataRow key={i} item={item}
                        checked={false}
                        onToggle={() => {}}
                        searchCols={searchCols}
                      />
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Selection summary + generate button */}
              <div className="flex items-center gap-3 mt-3">
                <span className="font-mono text-[10px] text-term-muted">
                  {selectedDomains.size} row{selectedDomains.size !== 1 ? "s" : ""} selected
                  {selectedNewCols.size > 0 && ` · ${selectedNewCols.size} new column${selectedNewCols.size !== 1 ? "s" : ""}`}
                </span>
                <div className="flex-1" />
                <button
                  onClick={generateScript}
                  disabled={selectedDomains.size === 0 || generating}
                  className="flex items-center gap-2 btn-cta px-4 py-2 disabled:opacity-40"
                >
                  {generating
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <Sparkles className="w-3.5 h-3.5" />}
                  {generating ? "generating…" : "generate migration script →"}
                </button>
              </div>
            </section>

            {/* ── Section 3: Migration script ── */}
            {(script || generating) && (
              <section>
                <div className="mb-2 font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
                  migration script
                </div>
                <ScriptPanel
                  script={script}
                  generating={generating}
                  onRun={runMigration}
                  running={running}
                  result={migResult}
                />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
