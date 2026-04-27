"use client"

interface ResultsSheetProps {
  columns: string[]
  rows: Record<string, unknown>[]
  newColumns?: string[]
  selectedDomains?: Set<string>
  selectedColumns?: Set<string>
  onDomainToggle?: (domain: string) => void
  onColumnToggle?: (col: string) => void
  showCheckboxes?: boolean
}

const SKIP_COLUMNS = ["id", "search_id"]

function renderCell(value: unknown): string {
  if (value === null || value === undefined) return "—"
  if (Array.isArray(value)) return value.join(", ")
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

export function ResultsSheet({
  columns,
  rows,
  newColumns = [],
  selectedDomains,
  selectedColumns,
  onDomainToggle,
  onColumnToggle,
  showCheckboxes = false,
}: ResultsSheetProps) {
  const visibleCols = columns.filter((c) => !SKIP_COLUMNS.includes(c))

  return (
    <div className="overflow-auto border-2 border-term-border">
      <table className="text-xs font-mono w-full border-collapse">
        <thead>
          <tr className="bg-term-s2 border-b-2 border-term-border">
            {showCheckboxes && <th className="px-3 py-2 text-left w-8" />}
            {visibleCols.map((col) => (
              <th
                key={col}
                className={[
                  "px-3 py-2 text-left whitespace-nowrap font-black text-[9px] uppercase tracking-widest",
                  newColumns.includes(col) ? "text-term-green" : "text-term-muted",
                  showCheckboxes ? "cursor-pointer hover:text-term-text" : "",
                ].join(" ")}
                onClick={() => showCheckboxes && onColumnToggle?.(col)}
              >
                {showCheckboxes && (
                  <input
                    type="checkbox"
                    checked={selectedColumns?.has(col) ?? true}
                    onChange={() => onColumnToggle?.(col)}
                    className="mr-2 accent-yellow-400"
                    onClick={(e) => e.stopPropagation()}
                  />
                )}
                {newColumns.includes(col) && <span className="mr-1">+</span>}
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={i}
              className={[
                "border-b border-term-border hover:bg-term-s2 transition-colors",
                showCheckboxes && selectedDomains?.has(row.domain as string)
                  ? "bg-term-s3"
                  : "",
              ].join(" ")}
            >
              {showCheckboxes && (
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selectedDomains?.has(row.domain as string) ?? false}
                    onChange={() => onDomainToggle?.(row.domain as string)}
                    className="accent-yellow-400"
                  />
                </td>
              )}
              {visibleCols.map((col) => (
                <td
                  key={col}
                  className="px-3 py-2 max-w-[200px] truncate text-term-text"
                >
                  {renderCell(row[col])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
