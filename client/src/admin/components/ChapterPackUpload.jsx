import { useRef, useState } from "react";
import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, Download, FileArchive, FileSpreadsheet, ListChecks, Loader2, MessageSquareText, PenLine, ScrollText, UploadCloud } from "lucide-react";
import axiosInstance from "@/api/axios";
import { DefaultLevelSelect } from "./CognitiveLevel";

// Chapter pack: the topics and every kind of question of one chapter in a single upload.
// 1. Download the template.  2. Fill only what you have.  3. Drop the file(s) here: everything is checked and shown.
// 4. Confirm: only the rows marked "to add" are saved. Anything missing is skipped; nothing is saved before step 4.
const ICONS = { topics: ListChecks, standard_mcq: BookOpen, scenario_mcq: MessageSquareText, short_question: PenLine, long_question: ScrollText };
const WORDS = { topics: ["topic", "topics"], standard_mcq: ["MCQ", "MCQs"], scenario_mcq: ["scenario MCQ", "scenario MCQs"], short_question: ["short question", "short questions"], long_question: ["long question", "long questions"] };
const plural = (kind, n) => `${n} ${WORDS[kind]?.[n === 1 ? 0 : 1] || "items"}`;
const accepted = (file) => /\.(xlsx|zip)$/i.test(file.name);

function Chip({ tone, children }) {
  const tones = { good: "bg-emerald-50 text-emerald-700 ring-emerald-200", skip: "bg-slate-100 text-slate-600 ring-slate-200", bad: "bg-rose-50 text-rose-700 ring-rose-200" };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-black ring-1 ${tones[tone]}`}>{children}</span>;
}

function SectionCard({ section }) {
  const Icon = ICONS[section.kind] || FileSpreadsheet;
  const [open, setOpen] = useState(false);
  const problems = section.problems || [];
  return <li className={`rounded-2xl border p-4 ${section.present ? "border-slate-200 bg-white" : "border-dashed border-slate-200 bg-slate-50/60"}`}>
    <div className="flex flex-wrap items-center gap-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${section.present ? "bg-primary-soft text-primary-dark" : "bg-slate-100 text-slate-400"}`}><Icon className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1 basis-40">
        <p className={`text-sm font-black ${section.present ? "text-slate-900" : "text-slate-500"}`}>{section.label}</p>
        {section.present
          ? <p className="truncate text-xs text-slate-500">{section.sources.join(" · ")}</p>
          : <p className="text-xs text-slate-500">Not in this upload, so it is skipped.</p>}
      </div>
      {section.present && <div className="flex w-full flex-wrap gap-1.5 sm:w-auto">
        {section.add > 0 && <Chip tone="good">{section.add} to add</Chip>}
        {section.skipped > 0 && <Chip tone="skip">{section.skipped} already there</Chip>}
        {section.errors > 0 && <Chip tone="bad">{section.errors} need fixing</Chip>}
        {section.total === 0 && <Chip tone="skip">No rows found</Chip>}
      </div>}
    </div>
    {problems.length > 0 && <div className="mt-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex items-center gap-1 text-xs font-black text-slate-600 hover:text-primary">
        <ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />{open ? "Hide" : "See"} the {problems.length} skipped {problems.length === 1 ? "row" : "rows"}
      </button>
      {open && <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto pr-1">
        {problems.map((item, index) => <li key={index} className="rounded-xl bg-slate-50 p-2.5 text-xs leading-5">
          <p className={item.status === "error" ? "font-black text-rose-700" : "font-black text-slate-600"}>{item.line ? `Row ${item.line}` : "Tab"}{item.source && section.sources.length > 1 ? ` · ${item.source}` : ""} — {item.status === "error" ? "needs fixing" : "skipped"}</p>
          {item.text && <p className="line-clamp-1 text-slate-500">{item.text}</p>}
          <p className="text-slate-700">{item.message}</p>
        </li>)}
      </ul>}
    </div>}
  </li>;
}

export default function ChapterPackUpload({ context, chapter, onImported }) {
  const [files, setFiles] = useState([]);
  const [phase, setPhase] = useState("idle"); // idle | checking | ready | saving | done
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [downloading, setDownloading] = useState("");
  const [defaultLevel, setDefaultLevel] = useState("");
  const input = useRef(null);
  const busy = phase === "checking" || phase === "saving";
  const message = (e, fallback) => e?.response?.data?.message || fallback;

  const download = async (format) => {
    setDownloading(format); setError("");
    try {
      const response = await axiosInstance.get("/questions/master/template", { responseType: "blob", params: { format, chapter: context.chapter } });
      const url = URL.createObjectURL(response.data);
      const link = Object.assign(document.createElement("a"), { href: url, download: format === "zip" ? "chapter-pack-files.zip" : "chapter-pack.xlsx" });
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { setError(message(e, "The template could not be downloaded. Please try again.")); }
    finally { setDownloading(""); }
  };

  const send = async (chosen, save, level = defaultLevel) => {
    const data = new FormData();
    chosen.forEach((file) => data.append("files", file));
    data.append("context", JSON.stringify(context));
    if (level) data.append("defaultLevel", level);
    if (save) data.append("save", "1");
    return (await axiosInstance.post("/questions/master/import", data, { timeout: 180000, headers: { "Content-Type": "multipart/form-data" } })).data;
  };

  const check = async (list) => {
    const chosen = [...list].filter(accepted);
    if (!chosen.length) { setError("Choose the filled template: an Excel file (.xlsx) or a ZIP of Excel files."); return; }
    const skipped = list.length - chosen.length;
    setFiles(chosen); setResult(null); setError(skipped ? `${skipped} ${skipped === 1 ? "file was" : "files were"} left out. Only .xlsx and .zip files can be uploaded.` : ""); setPhase("checking");
    try { setResult(await send(chosen, false)); setPhase("ready"); }
    catch (e) { setError(message(e, "These files could not be checked. Please try again.")); setFiles([]); setPhase("idle"); }
  };

  // A new default level: the same files are checked again with it.
  const changeDefaultLevel = async (value) => {
    setDefaultLevel(value);
    if (!files.length || phase !== "ready") return;
    setPhase("checking"); setError("");
    try { setResult(await send(files, false, value)); setPhase("ready"); }
    catch (e) { setError(message(e, "These files could not be checked. Please try again.")); setPhase("ready"); }
  };

  const save = async () => {
    setPhase("saving"); setError("");
    try { const data = await send(files, true); setResult(data); setPhase("done"); onImported?.(); }
    catch (e) { setError(message(e, "The import stopped. Items saved so far were kept; upload the files again to add the rest (items already saved are skipped).")); setPhase("ready"); }
  };

  const reset = () => { setFiles([]); setResult(null); setError(""); setPhase("idle"); };
  const summary = result?.summary;
  const imported = result?.imported;

  return <div className="space-y-5">
    <div className="rounded-2xl bg-primary-soft/60 p-4 text-sm leading-6 text-slate-700">
      <p className="font-black text-slate-900">Everything for <span className="text-primary-dark">{chapter?.name || "this chapter"}</span> in one upload</p>
      <p>Topics, MCQs, scenario MCQs, short and long questions. Fill in only what you have: whatever is missing is skipped, and nothing is saved until you confirm.</p>
      <ol className="mt-3 grid gap-2 text-xs font-bold text-slate-600 sm:grid-cols-3">
        <li className="rounded-xl bg-white/80 p-3"><b className="text-primary-dark">1 · Download</b><br />the template (one file, or a ZIP of separate files).</li>
        <li className="rounded-xl bg-white/80 p-3"><b className="text-primary-dark">2 · Fill it</b><br />topics first, then questions with their topic and <b>cognitive level</b> (Knowledge, Understanding or Application).</li>
        <li className="rounded-xl bg-white/80 p-3"><b className="text-primary-dark">3 · Upload</b><br />check the preview, then add everything.</li>
      </ol>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">Template</span>
      <button type="button" disabled={Boolean(downloading)} onClick={() => download("workbook")} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:border-primary hover:text-primary disabled:opacity-60">
        {downloading === "workbook" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}One Excel file <span className="font-semibold text-slate-400">(a tab for each)</span>
      </button>
      <button type="button" disabled={Boolean(downloading)} onClick={() => download("zip")} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:border-primary hover:text-primary disabled:opacity-60">
        {downloading === "zip" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileArchive className="h-4 w-4" />}ZIP of separate files <span className="font-semibold text-slate-400">(share the work)</span>
      </button>
    </div>

    {phase !== "done" && <div className="grid gap-3 sm:grid-cols-2">
      <DefaultLevelSelect value={defaultLevel} disabled={busy} onChange={changeDefaultLevel} />
      <p className="self-center rounded-xl bg-amber-50 p-3 text-xs font-bold leading-5 text-amber-800">Every question needs a cognitive level. Rows with a missing or misspelt level are not saved until fixed, unless you choose a default here for the empty cells.</p>
    </div>}

    {phase !== "done" && <>
      <button type="button" disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy) check(event.dataTransfer.files); }}
        className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition disabled:cursor-wait ${dragging ? "border-primary bg-primary-soft" : "border-slate-300 bg-slate-50 hover:border-primary hover:bg-primary-soft/40"}`}>
        {phase === "checking" ? <Loader2 className="h-8 w-8 animate-spin text-primary" /> : <UploadCloud className="h-8 w-8 text-primary" />}
        <span className="text-sm font-black text-slate-800">{phase === "checking" ? "Checking every tab and row..." : "Drop the filled file here, or click to choose"}</span>
        <span className="text-xs text-slate-500">One Excel file, a ZIP, or several Excel files together</span>
      </button>
      <input ref={input} type="file" accept=".xlsx,.zip" multiple className="hidden" onChange={(event) => { check(event.target.files); event.target.value = ""; }} />
    </>}

    {error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}

    {result && <div className="space-y-4">
      {phase === "done" && <div role="status" className="rounded-2xl bg-emerald-50 p-4 text-emerald-800">
        <p className="flex items-center gap-2 text-base font-black"><CheckCircle2 className="h-5 w-5" />{imported?.total ? `Added ${imported.total} ${imported.total === 1 ? "item" : "items"} to ${result.chapter?.name || "the chapter"}` : "Nothing new to add"}</p>
        {imported?.total > 0 && <p className="mt-1 text-sm font-bold">{["topics", "standard_mcq", "scenario_mcq", "short_question", "long_question"].filter((kind) => imported[kind] > 0).map((kind) => plural(kind, imported[kind])).join(" · ")}</p>}
        {result.failed?.length > 0 && <p className="mt-2 text-sm font-bold text-rose-700">{result.failed.length} could not be saved: {result.failed.slice(0, 3).map((item) => `${item.text || item.source} (${item.message})`).join("; ")}</p>}
      </div>}
      <ul className="grid gap-3 lg:grid-cols-2">{result.sections.map((section) => <SectionCard key={section.kind} section={section} />)}</ul>
      {result.notes?.length > 0 && <ul className="space-y-1 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">{result.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
        <p className="text-sm font-bold text-slate-600">
          {phase === "done" ? "Done. You can upload another pack for this chapter." : summary?.add ? `${summary.add} ${summary.add === 1 ? "item is" : "items are"} ready to add${summary.skipped ? ` · ${summary.skipped} already there` : ""}${summary.errors ? ` · ${summary.errors} need fixing` : ""}` : "Nothing new to add from these files."}
        </p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={reset} className="rounded-xl px-4 py-2 text-sm font-black text-slate-500 hover:bg-white disabled:opacity-50">{phase === "done" ? "Upload another" : "Choose other files"}</button>
          {phase !== "done" && <button type="button" disabled={busy || !summary?.add} onClick={save} className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2 text-sm font-black text-white hover:bg-primary-dark disabled:opacity-50">
            {phase === "saving" && <Loader2 className="h-4 w-4 animate-spin" />}{phase === "saving" ? "Adding..." : `Add ${summary?.add || 0} ${summary?.add === 1 ? "item" : "items"} to the chapter`}
          </button>}
        </div>
      </div>
    </div>}
  </div>;
}
