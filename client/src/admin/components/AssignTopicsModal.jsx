import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import axiosInstance from "@/api/axios";
import SmartSelect from "../../shared/CustomSelect";
import MathText from "../../shared/MathText";

// Puts the MCQs of a chapter that have no topic into topics, so they join the topic tests.
// Pick a topic for one MCQ in its own row, or tick several MCQs and move them together.
const PAGE = 100;
const message = (e, fallback) => e?.response?.data?.message || fallback;

export default function AssignTopicsModal({ chapter, onClose, onChanged }) {
  const [questions, setQuestions] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState("");
  const [moved, setMoved] = useState(0);
  const [error, setError] = useState("");

  const options = useMemo(() => chapter.topics.map((topic) => ({ value: topic._id, label: `${topic.topicNumber} · ${topic.name}` })), [chapter.topics]);

  const load = useCallback(async (append = false) => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ chapter: chapter._id, noTopic: "true", mcqOnly: "true", sort: "newest", limit: String(PAGE), page: "1" });
      const { data } = await axiosInstance.get(`/questions?${params}`);
      setQuestions((current) => (append ? [...current, ...data.questions.filter((q) => !current.some((c) => c._id === q._id))] : data.questions));
      setTotal(data.pagination?.total || 0);
      setMore((data.pagination?.pages || 1) > 1);
    } catch (e) { setError(message(e, "The MCQs could not be loaded. Please try again.")); }
    finally { setLoading(false); }
  }, [chapter._id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const close = () => onClose();

  const assign = async (ids, topic, key) => {
    if (!ids.length || !topic) return;
    setBusy(key); setError("");
    try {
      const { data } = await axiosInstance.post("/questions/assign-topic", { ids, topic });
      onChanged?.(); // the count behind this window updates right away
      setMoved((count) => count + data.updated);
      setPicked(new Set());
      await load();
      // After the reload, so the notice is not cleared by it.
      if (data.skipped) setError(`${data.skipped} ${data.skipped === 1 ? "MCQ" : "MCQs"} could not be moved: a scenario question stays with the topic of its passage.`);
    } catch (e) { setError(message(e, "The MCQs could not be moved. Please try again.")); }
    finally { setBusy(""); }
  };

  const allPicked = questions.length > 0 && questions.every((q) => picked.has(q._id));
  const toggle = (id) => setPicked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Assign MCQs to topics" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
    <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
      <header className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
        <div className="min-w-0">
          <h2 className="text-lg font-black text-slate-950">Assign MCQs to topics</h2>
          <p className="mt-1 text-sm text-slate-600">{chapter.name} · {loading && !questions.length ? "loading..." : `${total} ${total === 1 ? "MCQ has" : "MCQs have"} no topic`}</p>
          <p className="mt-1 text-xs text-slate-500">MCQs without a topic are not in any topic test. Choose a topic for each MCQ below, or tick several and move them together.</p>
        </div>
        <button type="button" onClick={close} disabled={Boolean(busy)} aria-label="Close" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>

      {questions.length > 0 && <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-[var(--brand-primary)]" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(questions.map((q) => q._id)))} />
          {picked.size ? `${picked.size} selected` : "Select all"}
        </label>
        <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-72 sm:flex-none"><SmartSelect size="sm" searchable value={target} onChange={setTarget} options={options} placeholder="Move selected to a topic..." /></div>
          <button type="button" disabled={!picked.size || !target || Boolean(busy)} onClick={() => assign([...picked], target, "bulk")} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-black text-white hover:bg-primary-dark disabled:opacity-50">
            {busy === "bulk" && <Loader2 className="h-4 w-4 animate-spin" />}Move {picked.size || ""} {picked.size === 1 ? "MCQ" : "MCQs"}
          </button>
        </div>
      </div>}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {moved > 0 && <p role="status" className="flex items-center gap-2 bg-emerald-50 px-5 py-2.5 text-sm font-bold text-emerald-700"><CheckCircle2 className="h-4 w-4" />{moved} {moved === 1 ? "MCQ was" : "MCQs were"} moved to {moved === 1 ? "a topic" : "topics"}. Use the "new MCQs" button of a topic to add them to its test.</p>}
        {error && <p role="alert" className="bg-rose-50 px-5 py-2.5 text-sm font-bold text-rose-700">{error}</p>}
        {loading && !questions.length ? <div className="grid place-items-center p-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
          : !questions.length ? <div className="p-12 text-center"><CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" /><p className="mt-3 text-base font-black text-slate-900">Every MCQ in this chapter has a topic</p><p className="mt-1 text-sm text-slate-500">Nothing is left to assign.</p></div>
          : <ul className="divide-y divide-slate-100">
            {questions.map((question) => <li key={question._id} className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 px-5 py-4 md:grid-cols-[auto_minmax(0,1fr)_260px] md:items-start ${picked.has(question._id) ? "bg-primary-soft/40" : ""}`}>
              <input type="checkbox" aria-label="Select this MCQ" className="mt-1 h-4 w-4 accent-[var(--brand-primary)]" checked={picked.has(question._id)} onChange={() => toggle(question._id)} />
              <div className="min-w-0">
                <p className="text-sm font-bold leading-6 text-slate-900"><MathText text={question.questionText} /></p>
                {question.options?.length > 0 && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{question.options.map((option) => `${option.key}. ${option.text}`).join("   ")}</p>}
              </div>
              <div className="relative col-start-2 md:col-start-auto">
                <SmartSelect size="sm" searchable value="" disabled={Boolean(busy)} onChange={(topic) => assign([question._id], topic, question._id)} options={options} placeholder="Choose a topic..." />
                {busy === question._id && <Loader2 className="absolute right-9 top-2.5 h-4 w-4 animate-spin text-primary" />}
              </div>
            </li>)}
          </ul>}
        {more && questions.length > 0 && <p className="px-5 py-3 text-center text-xs font-bold text-slate-500">Showing the newest {questions.length} of {total}. The next ones appear when these are moved.</p>}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-4">
        <p className="text-xs text-slate-500">{options.length ? `${options.length} ${options.length === 1 ? "topic" : "topics"} in this chapter` : "This chapter has no topics yet. Add topics first."}</p>
        <button type="button" onClick={close} disabled={Boolean(busy)} className="rounded-xl bg-slate-950 px-5 py-2.5 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-50">Done</button>
      </footer>
    </div>
  </div>;
}
