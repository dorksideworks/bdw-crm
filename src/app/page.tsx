import Link from "next/link";
import { logout } from "./actions";
import { EntriesTable } from "@/components/entries-table";
import { SearchBox } from "@/components/search-box";
import { isPublicApi } from "@/lib/api-access";
import { requireAdmin } from "@/lib/auth";
import { countByStatus, listEntries, parseFilters, type SortKey } from "@/lib/db";
import { STATUSES, STATUS_LABEL } from "@/lib/entry";

const PAGE_SIZE = 25;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function EntriesPage({ searchParams }: Props) {
  await requireAdmin();
  const raw = await searchParams;
  const get = (key: string) => {
    const v = raw[key];
    return Array.isArray(v) ? v[0] : v;
  };

  const filters = parseFilters(get);
  const counts = countByStatus(filters.q);
  const total = counts[filters.status ?? "all"];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(get("page"))) || 1));
  const offset = (page - 1) * PAGE_SIZE;
  const entries = listEntries(filters, { limit: PAGE_SIZE, offset });

  /** Link to this view with some parameters changed. Goes back to page 1 unless told otherwise. */
  const href = (changes: Record<string, string | null>, path = "/") => {
    const next = { q: filters.q, status: filters.status, sort: filters.sort, dir: filters.dir, ...changes };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) params.set(k, v);
    return `${path}?${params}`;
  };
  const sortHref = (key: SortKey) => {
    const firstDir = key === "createdAt" ? "desc" : "asc";
    const dir = filters.sort !== key ? firstDir : filters.dir === "asc" ? "desc" : "asc";
    return href({ sort: key, dir });
  };

  return (
    <>
      <header className="topbar">
        <p className="brand">Bodywise <span>CRM</span></p>
        {isPublicApi() && (
          <p className="notice" title="Run deploy.sh --live to accept forms only from the Bodywise websites">
            Accepting forms from any website (test mode)
          </p>
        )}
        <form action={logout}><button className="btn quiet">Sign out</button></form>
      </header>

      <main className="page">
        <div className="heading">
          <h1>Form entries</h1>
          {total > 0 && <a className="btn" href={href({}, "/export")}>Export CSV</a>}
        </div>

        <div className="toolbar">
          <nav className="tabs" aria-label="Filter by status">
            {([null, ...STATUSES] as const).map((s) => (
              <Link key={s ?? "all"} href={href({ status: s })} aria-current={filters.status === s ? "page" : undefined}>
                {s ? STATUS_LABEL[s] : "All"} <span>{counts[s ?? "all"]}</span>
              </Link>
            ))}
          </nav>
          <SearchBox initial={filters.q} />
        </div>

        {entries.length > 0 ? (
          <EntriesTable
            entries={entries}
            sort={filters.sort}
            dir={filters.dir}
            sortLinks={{
              fullName: sortHref("fullName"),
              personalID: sortHref("personalID"),
              status: sortHref("status"),
              createdAt: sortHref("createdAt"),
            }}
          />
        ) : filters.q || filters.status ? (
          <div className="empty">
            <h2>No matching entries</h2>
            <p>Try a different search or status.</p>
            <Link className="btn" href="/">Clear filters</Link>
          </div>
        ) : (
          <div className="empty">
            <h2>No entries yet</h2>
            <p>Forms submitted to <code>POST /api/entries</code> will show up here.</p>
          </div>
        )}

        {total > 0 && (
          <footer className="pager">
            <p>{offset + 1}–{offset + entries.length} of {total}</p>
            {pages > 1 && (
              <div>
                {page > 1 ? <Link className="btn" href={href({ page: String(page - 1) })}>Previous</Link>
                  : <span className="btn disabled">Previous</span>}
                {page < pages ? <Link className="btn" href={href({ page: String(page + 1) })}>Next</Link>
                  : <span className="btn disabled">Next</span>}
              </div>
            )}
          </footer>
        )}
      </main>
    </>
  );
}
