import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { LEVELS, LEVEL_BY_VALUE } from "../components/cognitiveLevels";
import { COGNITIVE, availability, balance, defaultMix, mixActive, mixOf, mixProblem, percentsFor, percentsTotal, plan, shortages } from "./cognitiveMix";
import { KIND_LABEL } from "./paperDefaults";
import { Pill, Toggle, input } from "./ui";

// ADMIN ONLY. The teacher chooses how many questions of each FBISE cognitive level a paper gets.
// The level is never printed on the paper and students never see it.
const MODES = [
  ["none", "No mix", "Pick questions as before, from every level."],
  ["percent", "Percentage per level", "For example 30% Knowledge, 30% Understanding, 40% Application. Any ratio that adds up to 100%."],
  ["levels", "Only some levels", "Use one or two levels only, in any ratio (for example Understanding and Application)."],
];
const PRESETS = [["Equal", 33, 33, 34], ["40 · 30 · 30", 40, 30, 30], ["30 · 30 · 40", 30, 30, 40], ["20 · 30 · 50", 20, 30, 50]];

// Fixes a total that is not 100 by moving the difference onto the biggest level.
function fixTotal(pct) {
  const next = { knowledge: pct.knowledge || 0, understanding: pct.understanding || 0, application: pct.application || 0 };
  const diff = 100 - percentsTotal(next);
  const biggest = COGNITIVE.reduce((best, level) => (next[level] > next[best] ? level : best), "knowledge");
  next[biggest] = Math.max(0, next[biggest] + diff);
  return next;
}
const equalSplit = (chosen) => {
  const out = { knowledge: 0, understanding: 0, application: 0 };
  const base = Math.floor(100 / chosen.length);
  chosen.forEach((level, index) => { out[level] = base + (index === chosen.length - 1 ? 100 - base * chosen.length : 0); });
  return out;
};

function PercentRows({ pct, onChange, only }) {
  return <div className="space-y-3">
    {LEVELS.filter((level) => !only || only.includes(level.value)).map((level) => <div key={level.value} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[150px_minmax(0,1fr)_84px]">
      <span className="flex items-center gap-2 text-sm font-black text-slate-800"><span className={`h-2.5 w-2.5 rounded-full ${level.bar}`} />{level.label}</span>
      <input type="range" min="0" max="100" step="1" aria-label={`${level.label} percent`} value={pct[level.value] || 0} onChange={(event) => onChange({ ...pct, [level.value]: Number(event.target.value) })} className="col-span-2 order-3 w-full accent-[var(--brand-primary)] sm:order-none sm:col-span-1" />
      <div className="flex items-center gap-1"><input type="number" min="0" max="100" inputMode="numeric" aria-label={`${level.label} percent number`} className={`${input} !min-h-10 text-center`} value={pct[level.value] ?? 0} onChange={(event) => onChange({ ...pct, [level.value]: Math.min(100, Math.max(0, Math.round(Number(event.target.value) || 0))) })} /><span className="text-sm font-black text-slate-500">%</span></div>
    </div>)}
  </div>;
}

// The percentages of one mix (the paper's, or one section's), with quick ratios and the "only these levels" chips.
function MixEditor({ pct, mode, onChange, label = "" }) {
  const chosen = COGNITIVE.filter((level) => (pct[level] || 0) > 0);
  const toggleLevel = (level) => {
    const next = chosen.includes(level) ? chosen.filter((item) => item !== level) : COGNITIVE.filter((item) => chosen.includes(item) || item === level);
    if (next.length) onChange(equalSplit(next));
  };
  const sum = percentsTotal(pct);
  return <div className="space-y-4">
    {mode === "levels" ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`${label} levels to use`}>
      <span className="text-xs font-extrabold uppercase tracking-[0.1em] text-slate-500">Use only</span>
      {LEVELS.map((level) => <button key={level.value} type="button" aria-pressed={chosen.includes(level.value)} onClick={() => toggleLevel(level.value)} className={`rounded-full px-3.5 py-2 text-sm font-black ring-1 ring-inset transition ${chosen.includes(level.value) ? level.tone : "bg-white text-slate-400 ring-slate-200 hover:text-slate-600"}`}>{level.label}</button>)}
    </div> : <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-extrabold uppercase tracking-[0.1em] text-slate-500">Quick ratios</span>
      {PRESETS.map(([name, k, u, a]) => <button key={name} type="button" onClick={() => onChange({ knowledge: k, understanding: u, application: a })} className="min-h-9 rounded-xl border border-slate-200 px-3 text-xs font-black text-slate-700 hover:border-primary hover:text-primary">{name}</button>)}</div>}
    <PercentRows pct={pct} only={mode === "levels" ? chosen : null} onChange={onChange} />
    <div className="flex flex-wrap items-center gap-3">
      <Pill tone={sum === 100 ? "green" : "red"}>Total {sum}%</Pill>
      {sum !== 100 ? <><span role="alert" className="text-sm font-bold text-rose-700">It must add up to 100%.</span><button type="button" onClick={() => onChange(fixTotal(pct))} className="min-h-9 rounded-xl bg-rose-600 px-3 text-xs font-black text-white hover:bg-rose-700">Make it 100%</button></> : <span className="inline-flex items-center gap-1 text-sm font-bold text-emerald-700"><CheckCircle2 className="h-4 w-4" />Ready</span>}
    </div>
  </div>;
}

const pick = (source) => ({ knowledge: source.knowledge || 0, understanding: source.understanding || 0, application: source.application || 0 });

export function CognitiveMixPanel({ config, outline, edit }) {
  const mix = mixOf(config);
  const active = mixActive(mix);
  const problem = mixProblem(mix, config.sections);
  const result = plan(config);
  const gaps = active && !problem ? shortages(config, outline) : [];
  const have = availability(config, outline);
  const untaggedAvailable = (have.mcq.untagged || 0) + (have.short.untagged || 0) + (have.long.untagged || 0);
  const setMix = (patch) => edit((c) => ({ ...c, options: { ...c.options, cognitiveMix: { ...defaultMix(), ...(c.options?.cognitiveMix || {}), ...patch } } }));
  const bySection = mix.scope === "sections";
  const setMode = (mode) => {
    if (mode !== "levels") return setMix({ mode });
    // "Only some levels" starts with two levels, Understanding and Application, which the teacher can change.
    const two = (p) => (COGNITIVE.filter((level) => p[level] > 0).length > 2 || !percentsTotal(p) ? equalSplit(["understanding", "application"]) : pick(p));
    setMix({ mode, ...two(mix), perSection: Object.fromEntries(Object.entries(mix.perSection || {}).map(([id, p]) => [id, two(p)])) });
  };
  const setScope = (scope) => {
    if (scope === "sections") {
      // Every section starts from the paper's mix; each can then be changed on its own.
      const base = percentsTotal(mix) === 100 ? pick(mix) : { knowledge: 30, understanding: 30, application: 40 };
      setMix({ scope, perSection: Object.fromEntries(config.sections.map((section) => [section.id, mix.perSection?.[section.id] || base])) });
    } else setMix({ scope, perSection: {} });
  };
  const setSectionMix = (sectionId, pct) => setMix({ perSection: { ...(mix.perSection || {}), [sectionId]: pct } });
  const dropSectionMix = (sectionId) => { const { [sectionId]: gone, ...rest } = mix.perSection || {}; void gone; setMix({ perSection: rest }); };

  return <div className="space-y-5">
    <div role="radiogroup" aria-label="Cognitive level mix" className="grid gap-3 sm:grid-cols-3">
      {MODES.map(([key, name, note]) => <label key={key} className={`relative cursor-pointer rounded-2xl border-2 p-4 transition ${mix.mode === key ? "border-primary bg-primary-soft" : "border-slate-200 hover:border-primary-muted"}`}>
        <input type="radio" name="cognitiveMixMode" className="sr-only" checked={mix.mode === key} onChange={() => setMode(key)} />
        <span className="block font-black text-slate-900">{name}</span><span className="mt-1 block text-xs leading-5 text-slate-500">{note}</span>
      </label>)}
    </div>

    {active && <>
      <div>
        <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.1em] text-slate-500">Apply the mix to</p>
        <div role="radiogroup" aria-label="Apply the mix to" className="grid gap-2 sm:grid-cols-2">
          {[["paper", "The whole paper", "One ratio, shared out over every section in proportion to its marks."], ["sections", "Each section separately", "For example MCQs 30 · 40 · 30 and short questions 20 · 50 · 30."]].map(([key, name, note]) => <label key={key} className={`relative flex cursor-pointer flex-col rounded-2xl border-2 px-4 py-3 transition ${(mix.scope || "paper") === key ? "border-primary bg-primary-soft" : "border-slate-200 hover:border-primary-muted"}`}>
            <input type="radio" name="cognitiveMixScope" className="sr-only" checked={(mix.scope || "paper") === key} onChange={() => setScope(key)} />
            <span className="text-sm font-black text-slate-900">{name}</span><span className="text-xs leading-5 text-slate-500">{note}</span>
          </label>)}
        </div>
      </div>

      {bySection ? <div className="grid gap-3 lg:grid-cols-2">
        {config.sections.map((section) => <div key={section.id} className="rounded-2xl border border-slate-200 p-4">
          <p className="mb-3 text-sm font-black text-slate-900">{section.name} <span className="text-xs font-bold text-slate-400">{KIND_LABEL[section.kind]} · {section.kind === "mcq" ? section.total : section.total * (section.choice ? 2 : 1)} questions</span></p>
          <MixEditor label={section.name} mode={mix.mode} pct={percentsFor(mix, section.id)} onChange={(next) => setSectionMix(section.id, next)} />
        </div>)}
      </div> : <div className="rounded-2xl border border-slate-200 p-4"><MixEditor label="Paper" mode={mix.mode} pct={mix} onChange={(next) => setMix(next)} /></div>}

      {problem && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-700">{problem}</p>}

      {!problem && result.active && <div className="overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="border-b border-slate-100 p-3 text-left text-sm font-black text-slate-900">What each level gets <span className="font-semibold text-slate-500">· questions (marks) · paper total {result.allMarks} marks</span></caption>
          <thead><tr className="text-left text-xs font-black uppercase tracking-wide text-slate-500"><th className="px-3 py-2">Section</th>{LEVELS.map((level) => <th key={level.value} className="px-3 py-2 text-center"><span className={`inline-block rounded-full px-2 py-0.5 ring-1 ring-inset ${level.tone}`}>{level.label}</span></th>)}</tr></thead>
          <tbody>
            {result.sections.map((row) => <tr key={row.section.id} className="border-t border-slate-100">
              <td className="px-3 py-2 font-semibold text-slate-800">{row.section.name} <span className="text-xs font-bold text-slate-400">{KIND_LABEL[row.section.kind]}</span></td>
              {LEVELS.map((level) => <td key={level.value} className="px-3 py-2 text-center">{row.counts ? <><b>{row.questions[level.value]}</b> <span className="text-xs text-slate-400">({row.marks[level.value]})</span></> : "–"}</td>)}
            </tr>)}
            <tr className="border-t-2 border-slate-200 bg-slate-50 font-black text-slate-900"><td className="px-3 py-2">Whole paper</td>{LEVELS.map((level) => <td key={level.value} className="px-3 py-2 text-center">{result.totals[level.value].questions} <span className="text-xs font-bold text-slate-500">({result.totals[level.value].marks} marks · {result.allMarks ? Math.round(result.totals[level.value].marks / result.allMarks * 100) : 0}%)</span></td>)}</tr>
          </tbody>
        </table>
      </div>}

      {gaps.length > 0 && <div role="alert" className="space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50 p-4">
        <p className="flex items-center gap-2 text-sm font-black text-amber-900"><AlertTriangle className="h-4 w-4" />The question bank does not have enough for this mix</p>
        <ul className="space-y-1 text-sm text-amber-900">{gaps.map((gap) => <li key={`${gap.kind}-${gap.level}`}><b>{LEVEL_BY_VALUE[gap.level].label} {KIND_LABEL[gap.kind].toLowerCase()}:</b> the paper needs {gap.need}, the chosen chapters have {gap.have}{gap.untaggedUsed ? ` (counting ${gap.untaggedUsed} untagged)` : ""}. <b>{gap.missing} missing.</b></li>)}</ul>
        <p className="text-xs text-amber-800">The paper will be filled with the other chosen levels and you will see this again after picking. Add or tag more questions, choose more chapters, or change the percentages.</p>
      </div>}

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><Toggle checked={Boolean(mix.includeUntagged)} onChange={(value) => setMix({ includeUntagged: value })} label="Also use untagged questions to fill gaps" />
        <span className="text-xs text-slate-500">{untaggedAvailable} untagged question{untaggedAvailable === 1 ? "" : "s"} in the chosen chapters. They are never counted as a level.</span></div>

      {!bySection && <details className="rounded-2xl border border-slate-200 px-4 py-3">
        <summary className="cursor-pointer text-sm font-bold text-slate-700">A different mix for one section {Object.keys(mix.perSection || {}).length ? <Pill tone="violet">{Object.keys(mix.perSection).length} set</Pill> : null}</summary>
        <div className="mt-3 space-y-4">
          {config.sections.map((section) => { const own = mix.perSection?.[section.id]; return <div key={section.id} className="rounded-xl border border-slate-100 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-black text-slate-800">{section.name} <span className="text-xs font-bold text-slate-400">{KIND_LABEL[section.kind]}</span></p>
              {own ? <button type="button" onClick={() => dropSectionMix(section.id)} className="text-xs font-black text-slate-500 underline hover:text-primary">Use the paper mix</button> : <button type="button" onClick={() => setSectionMix(section.id, pick(mix))} className="text-xs font-black text-primary underline">Set its own mix</button>}</div>
            {own && <div className="mt-3"><MixEditor label={section.name} mode={mix.mode} pct={own} onChange={(next) => setSectionMix(section.id, next)} /></div>}
          </div>; })}
        </div>
      </details>}
    </>}
  </div>;
}

// Live balance while picking: what the paper has now against the chosen mix. Admin only.
export function BalanceBar({ config, selection, questions }) {
  const mix = mixOf(config);
  const now = balance(config, selection, questions);
  if (!now.all) return null;
  const target = plan(config);
  const active = mixActive(mix) && !mixProblem(mix, config.sections) && target.active;
  const tagged = now.all - now.counts.untagged;
  const rows = [...LEVELS.map((level) => ({ key: level.value, label: level.label, bar: level.bar, tone: level.tone })), { key: "untagged", label: "Untagged", bar: "bg-slate-300", tone: "bg-slate-100 text-slate-500 ring-slate-200" }];
  const off = active ? COGNITIVE.map((level) => ({ level, diff: now.counts[level] - target.totals[level].questions })).filter((item) => item.diff !== 0) : [];
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Cognitive balance of this paper">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-base font-black text-slate-900">Cognitive balance</h3>
      {active ? (off.length || now.counts.untagged ? <Pill tone="amber">{off.length ? "Not exactly on target" : "Has untagged questions"}</Pill> : <Pill tone="green">On target</Pill>) : <Pill>No mix chosen</Pill>}
      <span className="text-xs text-slate-500">{now.all} questions · {now.allMarks} marks{tagged !== now.all ? ` · ${now.counts.untagged} untagged` : ""}</span>
    </div>
    <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={rows.map((row) => `${row.label} ${now.marks[row.key]} marks`).join(", ")}>
      {rows.map((row) => now.allMarks && now.marks[row.key] ? <span key={row.key} className={`${row.bar} h-full`} style={{ width: `${now.marks[row.key] / now.allMarks * 100}%` }} /> : null)}
    </div>
    {active && <div className="relative mt-1 h-3" aria-hidden="true">{COGNITIVE.reduce((acc, level) => { const from = acc.at; const width = target.allMarks ? target.totals[level].marks / target.allMarks * 100 : 0; acc.nodes.push(width > 0 ? <span key={level} className="absolute top-0 h-3 border-l-2 border-slate-500" style={{ left: `${from + width}%` }} title={`Target edge after ${LEVEL_BY_VALUE[level].label}`} /> : null); acc.at += width; return acc; }, { at: 0, nodes: [] }).nodes}</div>}
    <div className="mt-3 grid gap-2 sm:grid-cols-4">
      {rows.filter((row) => row.key !== "untagged" || now.counts.untagged).map((row) => { const want = active && row.key !== "untagged" ? target.totals[row.key] : null; const got = now.counts[row.key]; const diff = want ? got - want.questions : 0;
        return <div key={row.key} className={`rounded-xl p-2.5 ring-1 ring-inset ${row.tone}`}>
          <p className="text-xs font-black uppercase tracking-wide">{row.label}</p>
          <p className="mt-0.5 text-lg font-black">{got}<span className="ml-1 text-xs font-bold opacity-70">q · {now.marks[row.key]} marks</span></p>
          {want && <p className="text-xs font-bold">{diff === 0 ? `Target ${want.questions}: matches` : `Target ${want.questions}: ${diff > 0 ? `${diff} too many` : `${-diff} short`}`}</p>}
        </div>; })}
    </div>
  </div>;
}
