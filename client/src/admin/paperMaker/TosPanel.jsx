import { useEffect, useState } from "react";
import { FileDown, FileText, RefreshCw, Table2 } from "lucide-react";
import axiosInstance from "@/api/axios";
import { Button, card } from "./ui";

// Table of Specifications (ToS) of the paper, in the FBISE layout. ADMIN ONLY (it shows cognitive levels).
// The table is built on the server from the printed paper, so its question numbers match the chosen version.
const ROW_TONE = { knowledge: "bg-sky-50/60", understanding: "bg-amber-50/60", application: "bg-emerald-50/60", untagged: "bg-slate-50" };

export function TosTable({ tos }) {
  return <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white">
    <div className="px-4 pt-4 text-center"><h3 className="text-base font-black text-slate-900 sm:text-lg">{tos.title}</h3>{tos.subtitle && <p className="text-xs text-slate-500">{tos.subtitle}</p>}</div>
    <table className="mt-3 w-full min-w-[760px] border-collapse text-center text-[12px] leading-4 text-slate-800">
      <thead>
        <tr>
          <th className="border border-slate-400 px-2 py-2 text-left font-black">Content / Chapters</th>
          {tos.columns.map((column) => <th key={column.key} className="border border-slate-400 px-1.5 py-2 font-black">{column.heading}<span className="block text-[11px] font-semibold text-slate-600">{column.name}</span></th>)}
          <th rowSpan={2} className="w-10 border border-slate-400 px-1 font-black"><span className="inline-block [writing-mode:vertical-rl] rotate-180">Total Marks</span></th>
          <th rowSpan={2} className="w-10 border border-slate-400 px-1 font-black"><span className="inline-block [writing-mode:vertical-rl] rotate-180">Percentage</span></th>
        </tr>
        <tr>
          <th className="border border-slate-400 px-2 py-2 text-left text-[11px] font-black">Assessment Objectives (topics)</th>
          {tos.columns.map((column) => <th key={column.key} className="h-28 border border-slate-400 px-1 font-semibold"><span className="inline-block max-h-28 [writing-mode:vertical-rl] rotate-180">{column.topics ? `Topics ${column.topics}` : "–"}</span></th>)}
        </tr>
      </thead>
      <tbody>
        {tos.rows.map((row) => <tr key={row.level} className={ROW_TONE[row.level]}>
          <th scope="row" className="border border-slate-400 px-2 py-2 font-black">{row.short}<span className="block">{row.label}</span></th>
          {row.cells.map((lines, i) => <td key={tos.columns[i].key} className="border border-slate-400 px-1.5 py-2">{lines.length ? lines.map((line) => <span key={line} className="block whitespace-nowrap">{line}</span>) : "…"}</td>)}
          <td className="border border-slate-400 px-1 font-bold">{row.marks}</td>
          <td className="border border-slate-400 px-1 font-bold">{row.percent}</td>
        </tr>)}
        <tr><th scope="row" className="border border-slate-400 px-2 py-2 font-black">Total Marks</th>{tos.totals.marks.map((value, i) => <td key={tos.columns[i].key} className="border border-slate-400 px-1 py-2">{value}</td>)}<td className="border border-slate-400 px-1 font-black">{tos.totals.all}</td><td className="border border-slate-400" /></tr>
        <tr><th scope="row" className="border border-slate-400 px-2 py-2 font-black">Total Percentages</th>{tos.totals.percents.map((value, i) => <td key={tos.columns[i].key} className="border border-slate-400 px-1 py-2">{value}</td>)}<td className="border border-slate-400" /><td className="border border-slate-400 px-1 font-black">100%</td></tr>
      </tbody>
    </table>
    <div className="space-y-0.5 p-3 text-[11px] leading-4 text-slate-500">{tos.legend.map((line) => <p key={line}>{line}</p>)}</div>
  </div>;
}

export default function TosPanel({ paperId, dirty, save, version, download, blobMessage, onError }) {
  const [tos, setTos] = useState(null);
  const [busy, setBusy] = useState("");
  const [stale, setStale] = useState(false);
  // A change to the paper (or another version) makes the table on screen out of date.
  useEffect(() => { if (tos) setStale(true); }, [dirty, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedId = async () => (dirty || !paperId ? await save(true) : paperId);
  const show = async () => {
    setBusy("show");
    try {
      const id = await savedId();
      if (!id) return;
      const { data } = await axiosInstance.get(`/papers/${id}/tos`, { params: { format: "json", version } });
      setTos(data.tos); setStale(false);
    } catch (err) { onError(err.response?.data?.message || "The Table of Specifications could not be made."); } finally { setBusy(""); }
  };
  const file = async (format) => {
    setBusy(format);
    try {
      const id = await savedId();
      if (!id) return;
      const response = await axiosInstance.get(`/papers/${id}/tos`, { params: { format, version }, responseType: "blob", timeout: 120000 });
      download(response.data, /filename="([^"]+)"/.exec(response.headers["content-disposition"] || "")?.[1] || `Table-of-Specifications.${format}`);
    } catch (err) { onError(await blobMessage(err, "The Table of Specifications could not be made.")); } finally { setBusy(""); }
  };

  return <div className={`${card} space-y-4`}>
    <div className="flex flex-wrap items-start gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-dark"><Table2 className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-black text-slate-900">Table of Specifications (ToS)</h3>
        <p className="text-sm text-slate-500">How much of the paper comes from each chapter and each cognitive level, with the question numbers of version {version}. For teachers only: it is never printed on the paper.</p>
      </div>
    </div>
    <div className="flex flex-wrap gap-2.5">
      <Button icon={tos ? RefreshCw : Table2} loading={busy === "show"} onClick={show}>{tos ? (stale ? "Update the table" : "Refresh") : "Show the ToS"}</Button>
      <Button variant="secondary" icon={FileText} loading={busy === "docx"} onClick={() => file("docx")}>ToS Word</Button>
      <Button variant="secondary" icon={FileDown} loading={busy === "pdf"} onClick={() => file("pdf")}>ToS PDF</Button>
    </div>
    {tos && stale && <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">The paper or version changed. Update the table to see the latest numbers.</p>}
    {tos && <TosTable tos={tos} />}
  </div>;
}
