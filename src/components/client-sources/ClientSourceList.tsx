"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/crm/Icon";
import { absTime } from "@/components/crm/format";
import type { PublicClientSource } from "@/lib/client-sources/store";
import type { UiCopy, UiLang } from "@/lib/ui";

type Copy = UiCopy["clientSources"];

export function ClientSourceList({ copy, lang, sources }: { copy: Copy; lang: UiLang; sources: PublicClientSource[] }) {
  const router = useRouter();
  const t = copy.screens;
  const a = copy.admin;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const kinds = [...new Map(sources.map((s) => [s.kind, s.kindLabel[lang]]))];
  const q = query.trim().toLowerCase();
  const rows = sources.filter((s) => (!kind || s.kind === kind) && `${s.label} ${s.kindLabel[lang]}`.toLowerCase().includes(q));

  return (
    <>
      <div className="source-toolbar">
        <label className="crm-search">
          <Icon name="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            autoComplete="off"
          />
        </label>
        {kinds.length > 1 ? (
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t.colType}>
            <option value="">{t.allTypes}</option>
            {kinds.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <div className="empty-state">
          <p>{t.noMatches}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{a.colName}</th>
                <th>{t.colType}</th>
                <th>{a.status}</th>
                <th>{a.contacts}</th>
                <th>{t.colUpdated}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const href = `/client-sources/${encodeURIComponent(s.id)}`;
                return (
                  <tr key={s.id} className="click-row" onClick={() => router.push(href)}>
                    <td>
                      <Link href={href} onClick={(e) => e.stopPropagation()}>
                        {s.label || s.kindLabel[lang]}
                      </Link>
                    </td>
                    <td className="muted">{s.kindLabel[lang]}</td>
                    <td>
                      <span className={`badge${s.status === "error" ? " badge-warn" : ""}`}>
                        {copy.statuses[s.status as keyof Copy["statuses"]] ?? s.status}
                      </span>
                    </td>
                    <td>{s.contactCount.toLocaleString(lang)}</td>
                    <td className="muted">{s.lastSyncAt ? absTime(s.lastSyncAt, lang) : a.never}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
