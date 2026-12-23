"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { statusTone } from "@/lib/ui/status";

export type Column<T> = {
  key: string;
  label: string;
  num?: boolean;
  width?: string;
  render: (row: T) => ReactNode;
};

export type DataViewProps<T> = {
  /** Used to remember layout choices per page. */
  id: string;
  rows: T[];
  rowKey: (row: T) => string;
  title: (row: T) => ReactNode;
  subtitle?: (row: T) => ReactNode;
  status: (row: T) => string;
  statusLabel: (status: string) => string;
  /** Statuses in workflow order. Groups and board columns follow it. */
  statusOrder: readonly string[];
  columns: Column<T>[];
  onOpen: (row: T) => void;
  searchText: (row: T) => string;
  /** Plural name, lower case, for search placeholder and empty text. */
  noun: string;
  /** Heading for the first column, such as "Order". */
  itemLabel: string;
  amount?: (row: T) => number | null;
  currency?: string;
  /** Short lines for board cards. */
  cardMeta?: (row: T) => (string | null | undefined)[];
  views?: { label: string; filter: (row: T) => boolean }[];
  tools?: ReactNode;
  loading?: boolean;
  emptyText: string;
};

/** Money the same way in every list: ₦ for naira, the currency code otherwise, always two decimals. */
export const money = (value: number, currency = "NGN") => {
  const amount = value.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === "NGN" ? `₦${amount}` : `${currency} ${amount}`;
};
const DOTS: Record<string, string> = { grey: "#9aa0aa", blue: "#3d62e0", green: "#2e9e5f", amber: "#d99a1e", red: "#d9473a" };

function remembered<V extends string>(key: string, fallback: V, allowed: readonly V[]): V {
  try {
    const value = window.localStorage.getItem(key) as V | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
function remember(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the choice just is not kept.
  }
}

/** Lists of records: views, search, grouping with totals, and a table or board layout. */
export default function DataView<T>(props: DataViewProps<T>) {
  const { id, rows, rowKey, title, subtitle, status, statusLabel, statusOrder, columns, onOpen, searchText, noun, itemLabel, amount, currency, cardMeta, views = [], tools, loading, emptyText } = props;
  const [view, setView] = useState(0);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [layout, setLayout] = useState<"table" | "board">("table");
  const [grouping, setGrouping] = useState<"status" | "none">("status");

  useEffect(() => {
    setLayout(remembered(`fv:layout:${id}`, "table", ["table", "board"] as const));
    setGrouping(remembered(`fv:group:${id}`, "status", ["status", "none"] as const));
  }, [id]);

  const allViews = useMemo(() => [{ label: "All", filter: () => true }, ...views], [views]);
  const counts = useMemo(() => allViews.map((item) => rows.filter(item.filter).length), [allViews, rows]);
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    const filter = allViews[view]?.filter ?? (() => true);
    return rows.filter((row) => filter(row) && (statusFilter === "ALL" || status(row) === statusFilter) && (!text || searchText(row).toLowerCase().includes(text)));
  }, [rows, allViews, view, statusFilter, query, status, searchText]);

  const order = useMemo(() => {
    const seen = new Set(statusOrder);
    return [...statusOrder, ...[...new Set(rows.map(status))].filter((code) => !seen.has(code))];
  }, [statusOrder, rows, status]);
  const groups = useMemo(() => {
    if (grouping === "none" || layout === "board") return [{ code: null as string | null, rows: shown }];
    return order.map((code) => ({ code, rows: shown.filter((row) => status(row) === code) })).filter((group) => group.rows.length > 0);
  }, [grouping, layout, order, shown, status]);

  const setAndKeepLayout = (value: "table" | "board") => { setLayout(value); remember(`fv:layout:${id}`, value); };
  const setAndKeepGrouping = (value: "status" | "none") => { setGrouping(value); remember(`fv:group:${id}`, value); };
  const total = (list: T[]) => (amount ? list.reduce((sum, row) => sum + (amount(row) ?? 0), 0) : 0);
  const statusesPresent = order.filter((code) => rows.some((row) => status(row) === code));

  const table = (list: T[], key: string) => (
    <div className="table-wrap stack-on-phone" key={key}>
      <table className="data-table clickable">
        <thead>
          <tr>
            <th scope="col" style={{ width: "30%" }}>{itemLabel}</th>
            {columns.map((column) => <th scope="col" key={column.key} className={column.num ? "num" : undefined} style={column.width ? { width: column.width } : undefined}>{column.label}</th>)}
            <th scope="col" style={{ width: "13%" }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {list.map((row) => (
            <tr key={rowKey(row)} tabIndex={0} onClick={() => onOpen(row)} onKeyDown={(event) => { if (event.key === "Enter") onOpen(row); }}>
              <th scope="row"><span className="primary-cell"><strong>{title(row)}</strong>{subtitle && <small>{subtitle(row)}</small>}</span></th>
              {columns.map((column) => <td key={column.key} className={column.num ? "num" : undefined}>{column.render(row)}</td>)}
              <td><span className={`chip block ${statusTone(status(row))}`}>{statusLabel(status(row))}</span></td>
            </tr>
          ))}
        </tbody>
        {amount && list.length > 1 && (
          <tfoot>
            <tr>
              <td />
              {columns.map((column, index) => {
                const amountIndex = columns.findIndex((item) => item.num);
                if (index === amountIndex) return <td key={column.key} className="num total">{money(total(list), currency)}</td>;
                if (index === amountIndex - 1) return <td key={column.key} className="total-label">Total</td>;
                return <td key={column.key} />;
              })}
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );

  return (
    <>
      {allViews.length > 1 && (
        <div className="view-tabs" role="tablist" aria-label="Views">
          {allViews.map((item, index) => (
            <button type="button" role="tab" key={item.label} aria-selected={view === index} onClick={() => setView(index)}>{item.label}<span>{counts[index]}</span></button>
          ))}
        </div>
      )}
      <div className="list-toolbar">
        <label className="list-search">
          <Search aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${noun}`} aria-label={`Search ${noun}`} />
        </label>
        {statusesPresent.length > 1 && (
          <select className="compact-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Status">
            <option value="ALL">Any status</option>
            {statusesPresent.map((code) => <option key={code} value={code}>{statusLabel(code)}</option>)}
          </select>
        )}
        <span className="spacer" />
        {layout === "table" && (
          <>
            <span className="toolbar-label">Group by</span>
            <select className="compact-select" value={grouping} onChange={(event) => setAndKeepGrouping(event.target.value as "status" | "none")} aria-label="Group by">
              <option value="status">Status</option>
              <option value="none">Nothing</option>
            </select>
          </>
        )}
        <div className="segmented" role="group" aria-label="Layout">
          <button type="button" aria-pressed={layout === "table"} onClick={() => setAndKeepLayout("table")}>Table</button>
          <button type="button" aria-pressed={layout === "board"} onClick={() => setAndKeepLayout("board")}>Board</button>
        </div>
        {tools}
      </div>

      {loading ? (
        <p className="empty-line" role="status">Loading {noun}...</p>
      ) : shown.length === 0 ? (
        <div className="empty-state"><h3>No {noun} found</h3><p>{rows.length === 0 ? emptyText : "Try another search, view or status."}</p></div>
      ) : layout === "board" ? (
        <div className="board">
          {order.filter((code) => shown.some((row) => status(row) === code) || statusOrder.includes(code)).map((code) => {
            const list = shown.filter((row) => status(row) === code);
            if (list.length === 0 && !statusOrder.slice(0, 5).includes(code)) return null;
            return (
              <section className="board-column" key={code} aria-label={statusLabel(code)}>
                <h2><span className="tone-dot" style={{ background: DOTS[statusTone(code)] }} />{statusLabel(code)}<span className="count">{list.length}</span></h2>
                {list.map((row) => {
                  const value = amount?.(row);
                  const meta = (cardMeta?.(row) ?? []).filter(Boolean);
                  return (
                    <button type="button" className="board-card" key={rowKey(row)} onClick={() => onOpen(row)}>
                      <strong>{title(row)}</strong>
                      {(subtitle || meta.length > 0) && <span className="meta">{subtitle && <span>{subtitle(row)}</span>}{meta.map((item, index) => <span key={index}>{item}</span>)}</span>}
                      {value !== null && value !== undefined && <span className="amount">{money(value, currency)}</span>}
                    </button>
                  );
                })}
                {list.length === 0 && <p className="board-empty">Nothing here</p>}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="data-groups">
          {groups.map((group) => group.code === null ? table(group.rows, "all") : (
            <section className="data-group" key={group.code} aria-label={statusLabel(group.code)}>
              <h2><span className="tone-dot" style={{ background: DOTS[statusTone(group.code)] }} />{statusLabel(group.code)}<span className="count">{group.rows.length}</span></h2>
              {table(group.rows, group.code)}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
