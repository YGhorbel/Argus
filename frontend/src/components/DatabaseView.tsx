"use client"

import { useState, useMemo } from "react"
import { ChevronRight, ChevronDown, ExternalLink, Search } from "lucide-react"
import type { Contact } from "@/lib/api"

const SKIP_EXTRA = new Set(["icp_score", "icp_tier", "priority"])

function TechBadge({ label }: { label: string }) {
  const color =
    /postgres/i.test(label) ? "text-term-blue border-term-blue/30 bg-term-blue/5" :
    /mysql|maria/i.test(label) ? "text-term-amber border-term-amber/30 bg-term-amber/5" :
    /mongo/i.test(label) ? "text-term-green border-term-green/30 bg-term-green/5" :
    "text-term-muted border-term-border bg-term-s2"
  return (
    <span className={`inline-block px-1.5 py-0.5 text-[9px] font-black uppercase tracking-widest border-2 ${color}`}>
      {label}
    </span>
  )
}

function ContactCard({ name, title, linkedin }: { name?: string; title?: string; linkedin?: string }) {
  if (!name) return null
  return (
    <div className="flex items-start gap-2 py-1">
      <span className="w-1 h-1 rounded-full bg-term-yellow mt-1.5 shrink-0" />
      <div className="min-w-0">
        <span className="text-term-text text-[11px] font-semibold">{name}</span>
        {title && <span className="text-term-dim text-[10px] ml-2">{title}</span>}
        {linkedin && (
          <a href={linkedin} target="_blank" rel="noopener noreferrer"
            className="ml-2 inline-flex items-center gap-0.5 text-term-blue text-[9px] hover:underline">
            <ExternalLink className="w-2.5 h-2.5" />in
          </a>
        )}
      </div>
    </div>
  )
}

function Row({ contact }: { contact: Contact }) {
  const [open, setOpen] = useState(false)
  const extra = contact.extra_fields ?? {}
  const industry = extra.industry as string | undefined
  const outreachAngle = extra.outreach_angle as string | undefined

  return (
    <>
      <tr
        className={`border-b border-term-border cursor-pointer transition-colors
          ${open ? "bg-term-s3" : "hover:bg-term-s2"}`}
        onClick={() => setOpen(!open)}
      >
        {/* expand toggle */}
        <td className="px-3 py-2 w-6">
          {open
            ? <ChevronDown className="w-3 h-3 text-term-muted" />
            : <ChevronRight className="w-3 h-3 text-term-dim" />}
        </td>

        {/* domain — the "git file path" */}
        <td className="px-2 py-2 font-mono text-[11px] text-term-yellow font-bold whitespace-nowrap">
          {contact.domain}
        </td>

        {/* name */}
        <td className="px-2 py-2 text-[12px] text-term-text font-semibold max-w-[200px] truncate">
          {contact.name}
        </td>

        {/* employees */}
        <td className="px-2 py-2 font-mono text-[10px] text-term-muted text-right tabular-nums whitespace-nowrap">
          {contact.employee_count ? contact.employee_count.toLocaleString() : "—"}
        </td>

        {/* funding */}
        <td className="px-2 py-2 font-mono text-[10px] text-term-muted whitespace-nowrap">
          {contact.funding_stage || "—"}
        </td>

        {/* industry */}
        <td className="px-2 py-2 font-mono text-[10px] text-term-dim max-w-[160px] truncate">
          {industry || "—"}
        </td>

        {/* technologies */}
        <td className="px-2 py-2">
          <div className="flex flex-wrap gap-1">
            {(contact.technologies || []).slice(0, 4).map(t => (
              <TechBadge key={t} label={t} />
            ))}
            {(contact.technologies || []).length > 4 && (
              <span className="text-[9px] text-term-dim">+{(contact.technologies || []).length - 4}</span>
            )}
          </div>
        </td>
      </tr>

      {/* Expanded detail row */}
      {open && (
        <tr className="border-b border-term-border bg-term-s3/50">
          <td />
          <td colSpan={6} className="px-4 py-3">
            <div className="grid grid-cols-2 gap-x-8 gap-y-3">

              {/* Contacts */}
              {!!(extra.contact_1_name || extra.contact_2_name) && (
                <div>
                  <div className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1.5">
                    Contacts
                  </div>
                  <ContactCard
                    name={extra.contact_1_name as string}
                    title={extra.contact_1_title as string}
                    linkedin={extra.contact_1_linkedin as string}
                  />
                  <ContactCard
                    name={extra.contact_2_name as string}
                    title={extra.contact_2_title as string}
                    linkedin={extra.contact_2_linkedin as string}
                  />
                </div>
              )}

              {/* Outreach */}
              {!!outreachAngle && (
                <div>
                  <div className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1.5">
                    Outreach angle
                  </div>
                  <div className="text-[10px] text-term-yellow font-semibold mb-1">{String(outreachAngle)}</div>
                  {!!extra.outreach_hook && (
                    <div className="text-[10px] text-term-muted italic leading-relaxed">
                      &ldquo;{String(extra.outreach_hook)}&rdquo;
                    </div>
                  )}
                </div>
              )}

              {/* All technologies */}
              {(contact.technologies || []).length > 0 && (
                <div>
                  <div className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1.5">
                    Technologies
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {contact.technologies!.map(t => <TechBadge key={t} label={t} />)}
                  </div>
                  {!!extra.ci_tools && (
                    <div className="mt-1 font-mono text-[10px] text-term-dim">
                      CI: {String(extra.ci_tools)}
                    </div>
                  )}
                  {!!extra.preview_env && (
                    <div className="font-mono text-[10px] text-term-dim">
                      Preview: {String(extra.preview_env)}
                    </div>
                  )}
                </div>
              )}

              {/* Buying signals */}
              {!!extra.buying_signals && (
                <div>
                  <div className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted mb-1.5">
                    Buying signals
                  </div>
                  <div className="text-[10px] text-term-text">{String(extra.buying_signals)}</div>
                </div>
              )}

              {/* LinkedIn */}
              {contact.linkedin_url && (
                <div className="col-span-2">
                  <a href={contact.linkedin_url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-term-blue hover:underline">
                    <ExternalLink className="w-3 h-3" />
                    {contact.linkedin_url}
                  </a>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

export function DatabaseView({ contacts }: { contacts: Contact[] }) {
  const [q, setQ] = useState("")

  const filtered = useMemo(() => {
    if (!q) return contacts
    const lo = q.toLowerCase()
    return contacts.filter(c =>
      c.name.toLowerCase().includes(lo) ||
      c.domain.toLowerCase().includes(lo) ||
      (c.funding_stage || "").toLowerCase().includes(lo) ||
      (c.technologies || []).some(t => t.toLowerCase().includes(lo))
    )
  }, [contacts, q])

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-term-border bg-term-s2 shrink-0">
        <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
          contacts
        </span>
        <span className="font-mono text-[9px] font-black text-term-yellow tabular-nums">
          {filtered.length}/{contacts.length}
        </span>
        <div className="flex-1" />
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-term-dim" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="filter companies…"
            className="pl-7 pr-3 py-1 bg-term-surface border-2 border-term-border text-[11px] font-mono
              text-term-text placeholder:text-term-dim focus:outline-none focus:border-term-yellow w-56"
          />
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-xs font-mono">
          <thead className="sticky top-0 z-10">
            <tr className="bg-term-s2 border-b border-term-border">
              <th className="w-6" />
              <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-yellow">domain</th>
              <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">company</th>
              <th className="px-2 py-2 text-right font-black text-[9px] uppercase tracking-widest text-term-muted">emp</th>
              <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">stage</th>
              <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">industry</th>
              <th className="px-2 py-2 text-left font-black text-[9px] uppercase tracking-widest text-term-muted">tech</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(c => <Row key={c.id} contact={c} />)}
          </tbody>
        </table>

        {filtered.length === 0 && (
          <div className="py-16 text-center font-mono text-[10px] text-term-dim uppercase tracking-widest">
            no results
          </div>
        )}
      </div>
    </div>
  )
}
