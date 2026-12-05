import { useContext, useEffect, useMemo, useState } from "react";
import { Check, ClipboardCheck, Loader2, Save } from "lucide-react";
import axiosInstance from "@/api/axios";
import { AppContext } from "../../context/AppContext";
import { CustomSelect } from "../components/CustomSelect";
import SmartSelect from "../../shared/CustomSelect";
import { DeleteButton } from "../components/AdminUI";
import DeleteConfirmationModal from "../components/DeleteConfirmationModal";
import MathText from "../../shared/MathText";
import { LevelBadge } from "../components/CognitiveLevel";
import { LEVELS, LEVEL_OPTIONS } from "../components/cognitiveLevels";
import { Link } from "react-router-dom";

const Field = ({ label, helper, children }) => (
  <label className="block">
    <span className="mb-1.5 block text-xs font-black uppercase tracking-wider text-slate-500">{label}</span>
    {children}
    {helper && <span className="mt-1.5 block text-xs font-semibold leading-5 text-slate-400">{helper}</span>}
  </label>
);

const defaultSettings = {
  allowResume: true,
  showCorrectAnswers: true,
  showResultImmediately: true,
  shuffleQuestions: false,
  shuffleOptions: false,
  maxAttempts: 0,
  startsAt: "",
  endsAt: "",
};

// datetime-local inputs use the browser's local time without a zone.
const toLocalInput = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
};
const toIso = (value) => value ? new Date(value).toISOString() : "";

const Toggle = ({ label, helper, checked, onChange }) => (
  <label className="flex items-start gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
    <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span><span className="block text-sm font-bold text-slate-800">{label}</span>{helper && <span className="block text-xs font-semibold leading-5 text-slate-400">{helper}</span>}</span>
  </label>
);

const sortByName = (items) => [...items].sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" }));
const sortByTitle = (items) => [...items].sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { numeric: true, sensitivity: "base" }));
const sortChapters = (items) => [...items].sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0) || (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" }));
const sortTopics = (items) => [...items].sort((a, b) => String(a.topicNumber || "").localeCompare(String(b.topicNumber || ""), undefined, { numeric: true, sensitivity: "base" }) || (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" }));

const AssessmentBuilder = () => {
  const { boards, classes, groups, isLoadingContext } = useContext(AppContext);
  const [form, setForm] = useState({
    title: "",
    description: "",
    type: "topic_test",
    board: "",
    class: "",
    group: "",
    subject: "",
    chapter: "",
    topic: "",
    durationMinutes: 30,
    timingMode: "",
    secondsPerQuestion: 60,
    status: "draft",
    ...defaultSettings,
  });
  const [subjects, setSubjects] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [topics, setTopics] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [questionCache, setQuestionCache] = useState({});
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPages, setQuestionPages] = useState(1);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [selected, setSelected] = useState([]);
  const [questionFilters, setQuestionFilters] = useState({ search: "", difficulty: "", type: "", cognitive: "" });
  const [assessmentToArchive, setAssessmentToArchive] = useState(null);
  const [assessments, setAssessments] = useState([]);
  const [editingId, setEditingId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { board, class: classId, group, subject, chapter, topic } = form;

  const updateStudyContext = (key, value) => {
    const reset = ["board", "class", "group"].includes(key)
      ? { subject: "", chapter: "", topic: "" }
      : key === "subject" ? { chapter: "", topic: "" } : key === "chapter" ? { topic: "" } : {};
    setForm((current) => ({ ...current, [key]: value, ...reset }));
    setSelected([]);
  };

  const changeTestType = (value) => {
    const reset = ["subject_test", "full_syllabus_test", "mock_test", "previous_paper_practice", "custom_practice"].includes(value)
      ? { chapter: "", topic: "" }
      : value === "chapter_test" ? { topic: "" } : {};
    setForm((current) => ({ ...current, type: value, ...reset }));
    setSelected([]);
  };

  useEffect(() => {
    const loadAssessments = async () => {
      const response = await axiosInstance.get("/assessments");
      setAssessments(sortByTitle(response.data.assessments || []));
    };
    loadAssessments().catch(() => setError("Some test builder data could not be loaded. Please refresh and try again."));
  }, []);

  useEffect(() => {
    const loadSubjects = async () => {
      if (!form.board || !form.class || !form.group) return setSubjects([]);
      const response = await axiosInstance.get(`/subjects?boardId=${form.board}&classId=${form.class}&groupId=${form.group}`);
      setSubjects(sortByName(response.data.subjects || []));
    };
    loadSubjects().catch(() => setError("Some test builder data could not be loaded. Please refresh and try again."));
  }, [form.board, form.class, form.group]);

  useEffect(() => {
    const loadChapters = async () => {
      if (!form.subject) return setChapters([]);
      const response = await axiosInstance.get(`/chapters?subjectId=${form.subject}&boardId=${form.board}&classId=${form.class}&groupId=${form.group}`);
      setChapters(sortChapters(response.data.chapters || []));
    };
    loadChapters().catch(() => setError("Some test builder data could not be loaded. Please refresh and try again."));
  }, [form.subject, form.board, form.class, form.group]);

  useEffect(() => {
    const loadTopics = async () => {
      if (!form.chapter) return setTopics([]);
      const response = await axiosInstance.get(`/topics/chapter/${form.chapter}`);
      setTopics(sortTopics(response.data.topics || []));
    };
    loadTopics().catch(() => setError("Some test builder data could not be loaded. Please refresh and try again."));
  }, [form.chapter]);

  useEffect(() => {
    setQuestionPage(1);
  }, [board, classId, group, subject, chapter, topic, form.type, questionFilters]);

  useEffect(() => {
    const controller = new AbortController();
    const loadQuestions = async () => {
      const needsChapter = ["chapter_test", "topic_test"].includes(form.type);
      if (!board || !classId || !group || !subject || (needsChapter && !chapter) || (form.type === "topic_test" && !topic)) {
        setQuestions([]);
        setLoadingQuestions(false);
        return;
      }
      const params = new URLSearchParams();
      if (board) params.set("board", board);
      if (classId) params.set("class", classId);
      if (group) params.set("group", group);
      if (subject) params.set("subject", subject);
      if (chapter) params.set("chapter", chapter);
      if (topic) params.set("topic", topic);
      if (questionFilters.search.trim()) params.set("search", questionFilters.search.trim());
      if (questionFilters.difficulty) params.set("difficulty", questionFilters.difficulty);
      if (questionFilters.type) params.set("type", questionFilters.type);
      if (questionFilters.cognitive) params.set("cognitive", questionFilters.cognitive);
      params.set("status", "published");
      setLoadingQuestions(true);
      setQuestions([]);
      const response = await axiosInstance.get(`/questions?mcqOnly=true&limit=25&page=${questionPage}&${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const items = response.data.questions || [];
      setQuestions(items);
      setQuestionCache((current) => ({ ...current, ...Object.fromEntries(items.map((item) => [item._id, item])) }));
      setQuestionPages(Math.max(1, response.data.pagination?.pages || 1));
    };
    loadQuestions().catch(() => {
      if (!controller.signal.aborted) setError("Questions could not be loaded. Please try again.");
    }).finally(() => { if (!controller.signal.aborted) setLoadingQuestions(false); });
    return () => controller.abort();
  }, [board, classId, group, subject, chapter, topic, form.type, questionFilters, questionPage]);

  // How many of the picked MCQs are at each cognitive level (admin only).
  const levelCounts = useMemo(() => {
    const counts = { knowledge: 0, understanding: 0, application: 0, untagged: 0 };
    for (const id of selected) counts[questionCache[id]?.cognitiveLevel || "untagged"] += 1;
    return counts;
  }, [selected, questionCache]);
  const totalMarks = useMemo(
    () => selected.reduce((sum, id) => sum + (questionCache[id]?.marks || 1), 0),
    [selected, questionCache]
  );
  // Chapter and topic tests saved before timing existed run at one minute per MCQ.
  const timingMode = form.timingMode || (["topic_test", "chapter_test"].includes(form.type) ? "per_question" : "total");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const payload = {
        ...form,
        timingMode,
        ...(timingMode === "per_question"
          ? { secondsPerQuestion: Number(form.secondsPerQuestion) || 60, durationMinutes: Math.max(1, Math.ceil(selected.length * (Number(form.secondsPerQuestion) || 60) / 60)) }
          : { secondsPerQuestion: undefined }),
        status: form.status,
        questions: selected.map((id, index) => ({ question: id, order: index + 1 })),
        passingMarks: Math.ceil(totalMarks * 0.4),
        maxAttempts: Number(form.maxAttempts) || 0,
        startsAt: toIso(form.startsAt),
        endsAt: toIso(form.endsAt),
      };
      const response = editingId
        ? await axiosInstance.put(`/assessments/${editingId}`, payload)
        : await axiosInstance.post("/assessments", payload);
      setAssessments((current) => sortByTitle([response.data.assessment, ...current.filter((item) => item._id !== response.data.assessment._id)]));
      setSelected([]);
      setEditingId("");
      setForm((current) => ({ ...current, title: "", description: "", status: "draft", ...defaultSettings }));
    } catch (err) {
      setError(err.response?.data?.message || "Unable to save test. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const toggleQuestion = (id) => {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };

  const toggleVisibleQuestions = () => {
    const visibleIds = questions.map((question) => question._id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
    setSelected((current) => allVisibleSelected
      ? current.filter((id) => !visibleIds.includes(id))
      : [...new Set([...current, ...visibleIds])]);
  };

  const publishAssessment = async (assessment, status = "published") => {
    setError("");
    try {
      const response = await axiosInstance.put(`/assessments/${assessment._id}`, { status });
      setAssessments((current) => sortByTitle(current.map((item) => item._id === assessment._id ? response.data.assessment : item)));
    } catch (err) {
      setError(err.response?.data?.message || "Unable to publish this test. Please check its questions and try again.");
    }
  };

  const archiveAssessment = async () => {
    if (!assessmentToArchive) return;
    setSaving(true);
    setError("");
    try {
      await axiosInstance.delete(`/assessments/${assessmentToArchive._id}`);
      setAssessments((current) => current.filter((item) => item._id !== assessmentToArchive._id));
      setAssessmentToArchive(null);
    } catch (err) {
      setError(err.response?.data?.message || "Unable to archive this test.");
    } finally {
      setSaving(false);
    }
  };

  const editTest = async (assessment) => {
    setError("");
    try {
      const response = await axiosInstance.get(`/assessments/${assessment._id}`);
      const draft = response.data.assessment;
      setForm((current) => ({
        ...current,
        title: draft.title || "",
        description: draft.description || "",
        type: draft.type,
        board: String(draft.board?._id || draft.board || ""),
        class: String(draft.class?._id || draft.class || ""),
        group: String(draft.group?._id || draft.group || ""),
        subject: String(draft.subject?._id || draft.subject || ""),
        chapter: String(draft.chapter?._id || draft.chapter || ""),
        topic: String(draft.topic?._id || draft.topic || ""),
        durationMinutes: draft.durationMinutes || 30,
        timingMode: draft.timingMode || "",
        secondsPerQuestion: draft.secondsPerQuestion || 60,
        status: draft.status,
        allowResume: draft.allowResume ?? true,
        showCorrectAnswers: draft.showCorrectAnswers ?? true,
        showResultImmediately: draft.showResultImmediately ?? true,
        shuffleQuestions: Boolean(draft.shuffleQuestions),
        shuffleOptions: Boolean(draft.shuffleOptions),
        maxAttempts: draft.maxAttempts || 0,
        startsAt: toLocalInput(draft.startsAt),
        endsAt: toLocalInput(draft.endsAt),
      }));
      setQuestionFilters({ search: "", difficulty: "", type: "", cognitive: "" });
      setQuestionCache((current) => ({ ...current, ...Object.fromEntries((draft.questions || []).filter((item) => item.question?._id).map((item) => [String(item.question._id), { ...item.question, marks: item.marks }])) }));
      setSelected((draft.questions || []).map((item) => String(item.question?._id || item.question)));
      setEditingId(draft._id);
      document.getElementById("test-builder-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      setError(err.response?.data?.message || "Unable to load this test for editing.");
    }
  };

  const cancelEdit = () => {
    setEditingId("");
    setSelected([]);
    setForm((current) => ({ ...current, title: "", description: "", status: "draft", ...defaultSettings }));
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="rounded-3xl bg-gradient-to-br from-primary-dark to-slate-950 p-7 text-white">
          <ClipboardCheck className="h-7 w-7" />
          <h1 className="mt-3 text-2xl font-black">MCQ Test Builder</h1>
          <p className="mt-1 text-sm text-primary-muted">Choose a syllabus topic, assemble reusable questions, then publish the test for students.</p>
          <Link to="/admin/assessments/publishing" className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-sm font-black text-white ring-1 ring-white/20 hover:bg-white/20"><Check size={16} />Publish or unpublish whole chapters and topics</Link>
        </header>

        <form id="test-builder-form" onSubmit={submit} className="grid scroll-mt-24 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Test Title" helper="This title is visible to students. Example: Chapter 1 Quick MCQ Test.">
                <input className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" placeholder="Assessment title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </Field>
              <Field label="Test Type" helper="Topic tests appear on that topic. Chapter tests appear on the chapter test list.">
                <SmartSelect value={form.type} onChange={changeTestType} options={[{ value: "topic_test", label: "Topic Test" }, { value: "chapter_test", label: "Chapter Test" }, { value: "subject_test", label: "Subject Test" }, { value: "full_syllabus_test", label: "Full Syllabus Test" }, { value: "mock_test", label: "Mock Test" }, { value: "previous_paper_practice", label: "Previous Paper Practice" }]} placeholder="Choose test type" />
              </Field>
            </div>
            <div className="mt-4">
              <Field label="Test overview" helper="Describe the actual chapter/topic concepts and question coverage in your own words. This appears on the public test page and in its search preview; 80+ useful characters enable indexing.">
                <textarea className="min-h-20 w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm" placeholder="What will students practise in this test?" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <CustomSelect label="Board" value={form.board} onChange={(value) => updateStudyContext("board", value)} options={boards} placeholder="Board" isLoading={isLoadingContext} />
              <CustomSelect label="Class" value={form.class} onChange={(value) => updateStudyContext("class", value)} options={classes} placeholder="Class" isLoading={isLoadingContext} />
              <CustomSelect label="Group" value={form.group} onChange={(value) => updateStudyContext("group", value)} options={groups} placeholder="Group" isLoading={isLoadingContext} />
              <CustomSelect label="Subject" value={form.subject} onChange={(value) => updateStudyContext("subject", value)} options={subjects} placeholder="Subject" />
              <CustomSelect label="Chapter" value={form.chapter} onChange={(value) => updateStudyContext("chapter", value)} options={chapters} placeholder="Chapter" />
              <CustomSelect label="Topic" value={form.topic} onChange={(value) => updateStudyContext("topic", value)} options={topics} placeholder="Topic" />
            </div>
            {topic && <Link to={`/admin/assessments/questions?${new URLSearchParams({ board, class: classId, group, subject, chapter, topic, publishedOnly: "true", contentType: "mcq" })}`} className="mt-4 inline-block text-sm font-bold text-primary underline underline-offset-4">Manage this topic's published MCQs</Link>}

            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="mt-6">
              <h2 className="mb-1 text-sm font-black uppercase tracking-wider text-slate-700">Add from Question Bank</h2>
              <p className="mb-3 text-xs leading-5 text-slate-500">Matching saved MCQs appear here. Publish this test when it is ready for students.</p>
              <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Find a question">
                  <input value={questionFilters.search} onChange={(event) => setQuestionFilters((current) => ({ ...current, search: event.target.value }))} placeholder="Search question text" className="min-h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
                </Field>
                <Field label="Difficulty">
                  <SmartSelect value={questionFilters.difficulty} onChange={(value) => setQuestionFilters((current) => ({ ...current, difficulty: value }))} options={[{ value: "easy", label: "Easy" }, { value: "medium", label: "Medium" }, { value: "hard", label: "Hard" }]} placeholder="Any difficulty" />
                </Field>
                <Field label="Cognitive level">
                  <SmartSelect value={questionFilters.cognitive} onChange={(value) => setQuestionFilters((current) => ({ ...current, cognitive: value }))} options={[...LEVEL_OPTIONS, { value: "untagged", label: "Untagged" }]} placeholder="Any level" />
                </Field>
                <Field label="MCQ format">
                  <SmartSelect value={questionFilters.type} onChange={(value) => setQuestionFilters((current) => ({ ...current, type: value }))} options={[{ value: "standard_mcq", label: "Standard MCQ" }, { value: "scenario_mcq", label: "Scenario MCQ" }]} placeholder="Any format" />
                </Field>
              </div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                <p className="text-xs font-bold text-slate-600">{questions.length} matching · {selected.length} selected for this test</p>
                <div className="flex gap-2">
                  <button type="button" onClick={toggleVisibleQuestions} disabled={!questions.length} className="rounded-lg px-3 py-2 text-xs font-black text-primary hover:bg-white disabled:opacity-50">Select all shown</button>
                  <button type="button" onClick={() => setSelected([])} disabled={!selected.length} className="rounded-lg px-3 py-2 text-xs font-black text-slate-500 hover:bg-white disabled:opacity-50">Clear selection</button>
                </div>
              </div>
              <div className="max-h-[520px] space-y-3 overflow-y-auto pr-1">
                {loadingQuestions && <p role="status" className="text-sm text-slate-500">Loading questions...</p>}
                {!questions.length && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">Select board, class, group, subject and chapter to find matching MCQs.</p>}
                {questions.map((question) => (
                  <button key={question._id} type="button" onClick={() => toggleQuestion(question._id)} className={`w-full rounded-2xl border p-4 text-left transition ${selected.includes(question._id) ? "border-primary-muted bg-primary-soft" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                    <p className="font-black text-slate-900"><MathText text={question.questionText} /></p>
                    {question.imageUrls?.[0] && <img src={question.imageUrls[0]} alt={question.imageAlt || "Question diagram"} className="mt-2 max-h-28 max-w-full rounded-lg border border-slate-200 object-contain" loading="lazy" />}
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold uppercase text-slate-400">{question.difficulty} · {question.marks} marks <LevelBadge level={question.cognitiveLevel} className="!px-2 !py-0.5 !text-[11px] !normal-case" /></p>
                  </button>
                ))}
              </div>
              {questionPages > 1 && <nav aria-label="Question pages" className="mt-3 flex items-center justify-between gap-2 text-sm">
                <button type="button" disabled={loadingQuestions || questionPage <= 1} onClick={() => setQuestionPage((page) => page - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">Previous</button>
                <span>Page {questionPage} of {questionPages}</span>
                <button type="button" disabled={loadingQuestions || questionPage >= questionPages} onClick={() => setQuestionPage((page) => page + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">Next</button>
              </nav>}
            </div>
          </section>

          <aside className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:sticky lg:top-24 lg:self-start">
            <h2 className="text-lg font-black text-slate-950">Test Summary</h2>
            <div className="mt-4 grid grid-cols-2 gap-3 text-center">
              <span className="rounded-2xl bg-slate-50 p-4 text-sm font-black">{selected.length}<br /><small>Questions</small></span>
              <span className="rounded-2xl bg-slate-50 p-4 text-sm font-black">{totalMarks}<br /><small>Marks</small></span>
            </div>
            {selected.length > 0 && <div className="mt-3 rounded-2xl bg-slate-50 p-3" aria-label="Cognitive balance of the selected MCQs">
              <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Cognitive balance (admin only)</p>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">{[...LEVELS.map((level) => ({ key: level.value, bar: level.bar })), { key: "untagged", bar: "bg-slate-400" }].map((row) => levelCounts[row.key] ? <span key={row.key} className={`${row.bar} h-full`} style={{ width: `${levelCounts[row.key] / selected.length * 100}%` }} /> : null)}</div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-black">{LEVELS.map((level) => <span key={level.value} className={`rounded-full px-2 py-0.5 ring-1 ring-inset ${level.tone}`}>{level.label} {levelCounts[level.value]}</span>)}{levelCounts.untagged > 0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-500 ring-1 ring-inset ring-slate-200">Untagged {levelCounts.untagged}</span>}</div>
            </div>}
            <div className="mt-4">
              <Field label="Test time" helper={timingMode === "per_question" ? `Each MCQ gets this many seconds (${selected.length} MCQs = ${Math.ceil(selected.length * (Number(form.secondsPerQuestion) || 0) / 60)} min).` : "Total time for the whole test, in minutes. Shorter sets students pick get a matching share."}>
                <div className="mb-2 flex gap-1 rounded-xl bg-slate-100 p-1" role="radiogroup" aria-label="Timing type">
                  {[["per_question", "Per question"], ["total", "Total time"]].map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={timingMode === value} onClick={() => setForm({ ...form, timingMode: value })} className={`flex-1 rounded-lg px-2 py-2 text-xs font-black transition ${timingMode === value ? "bg-white text-primary shadow-sm" : "text-slate-500"}`}>{label}</button>)}
                </div>
                {timingMode === "per_question"
                  ? <input type="number" min="10" max="600" aria-label="Seconds per MCQ" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" value={form.secondsPerQuestion} onChange={(e) => setForm({ ...form, secondsPerQuestion: Number(e.target.value) })} />
                  : <input type="number" min="1" max="1440" aria-label="Total minutes" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })} />}
              </Field>
            </div>
            <details className="mt-3 rounded-2xl border border-slate-200 p-3">
              <summary className="cursor-pointer text-xs font-black uppercase tracking-wider text-slate-500">Test settings</summary>
              <div className="mt-3 space-y-2">
                <Toggle label="Shuffle question order" helper="Each attempt gets a different order. Scenario questions stay together." checked={form.shuffleQuestions} onChange={(value) => setForm({ ...form, shuffleQuestions: value })} />
                <Toggle label="Shuffle answer options" helper="Options are relabelled A, B, C, D per attempt." checked={form.shuffleOptions} onChange={(value) => setForm({ ...form, shuffleOptions: value })} />
                <Toggle label="Allow resuming" helper="Students can continue an unfinished attempt while time remains." checked={form.allowResume} onChange={(value) => setForm({ ...form, allowResume: value })} />
                <Toggle label="Show result after submission" helper="Turn off to hold results; turn on later to release them and add them to the leaderboard." checked={form.showResultImmediately} onChange={(value) => setForm({ ...form, showResultImmediately: value })} />
                <Toggle label="Show correct answers" helper="Reveal answer keys and explanations on the result page." checked={form.showCorrectAnswers} onChange={(value) => setForm({ ...form, showCorrectAnswers: value })} />
                <Field label="Allowed attempts" helper="0 means unlimited.">
                  <input type="number" min="0" max="100" step="1" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" value={form.maxAttempts} onChange={(e) => setForm({ ...form, maxAttempts: e.target.value })} />
                </Field>
                <Field label="Opens at" helper="Optional. Leave empty to open immediately.">
                  <input type="datetime-local" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
                </Field>
                <Field label="Closes at" helper="Optional. Attempts in progress end at this time.">
                  <input type="datetime-local" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
                </Field>
              </div>
            </details>
            <div className="mt-3">
              <Field label="Save as" helper="Publish now to make this test appear to students, or keep it as a draft.">
                <SmartSelect value={form.status} onChange={(value) => setForm({ ...form, status: value })} options={[{ value: "draft", label: "Draft" }, { value: "published", label: "Published" }]} placeholder="Choose status" />
              </Field>
            </div>
            <button disabled={saving || selected.length === 0 || !form.title.trim() || !board || !classId || !group || !subject || (["chapter_test", "topic_test"].includes(form.type) && !chapter) || (form.type === "topic_test" && !topic)} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-black text-white disabled:opacity-50">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {editingId ? (form.status === "published" ? "Save & republish" : "Save draft") : `Save Test ${form.status === "published" ? "& Publish" : "as Draft"}`}
            </button>
            {editingId && <button type="button" onClick={cancelEdit} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600">Cancel editing</button>}
          </aside>
        </form>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-black text-slate-950">Your Tests</h2>
          <p className="mt-1 text-sm text-slate-500">Drafts are private. Publishing another test for the same topic adds its MCQs to the topic test; it does not replace earlier questions.</p>
          <div className="mt-4 divide-y divide-slate-100">
            {!assessments.length && <p className="py-6 text-sm text-slate-500">No tests created yet. Build one above from the question bank.</p>}
            {assessments.map((assessment) => (
              <div key={assessment._id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div>
                  <p className="font-black text-slate-900">{assessment.title}</p>
                  <p className="text-xs font-bold uppercase text-slate-400">{assessment.type.replaceAll("_", " ")} · {assessment.status} · {assessment.questionCount || assessment.questions?.length || 0} questions</p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => editTest(assessment)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700">Edit</button>
                  <button type="button" role="switch" aria-checked={assessment.status === "published"} onClick={() => publishAssessment(assessment, assessment.status === "published" ? "draft" : "published")} title={assessment.status === "published" ? "Unpublish: hide from students" : "Publish: show to students"} className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-xs font-black text-slate-600 hover:bg-slate-50">
                    <span className={`relative inline-flex h-6 w-10 items-center rounded-full transition-colors ${assessment.status === "published" ? "bg-emerald-500" : "bg-slate-300"}`}><span className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${assessment.status === "published" ? "translate-x-5" : "translate-x-1"}`} /></span>
                    {assessment.status === "published" ? "Published" : "Draft"}
                  </button>
                  <DeleteButton onClick={() => setAssessmentToArchive(assessment)} title="Archive test" aria-label={`Archive ${assessment.title}`} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <DeleteConfirmationModal
        isOpen={Boolean(assessmentToArchive)}
        onClose={() => setAssessmentToArchive(null)}
        onConfirm={archiveAssessment}
        itemName={assessmentToArchive?.title || "this test"}
        entityName="Test"
        actionVerb="archive"
        confirmLabel="Archive test"
        isDeleting={saving}
        description="This removes the test from student listings. Existing student attempts and results remain in the learning history."
      />
    </div>
  );
};

export default AssessmentBuilder;
