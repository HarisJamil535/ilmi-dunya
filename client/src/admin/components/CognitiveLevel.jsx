import { LEVELS, LEVEL_BY_VALUE, UNTAGGED_TONE } from "./cognitiveLevels";

// The small coloured label ("Knowledge"); untagged questions show a grey "Untagged".
export function LevelBadge({ level, className = "" }) {
  const found = LEVEL_BY_VALUE[level];
  return <span title={found ? found.hint : "No cognitive level yet"} className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-black ring-1 ring-inset ${found ? found.tone : UNTAGGED_TONE} ${className}`}>{found ? found.label : "Untagged"}</span>;
}

// A badge that is also a dropdown: changes one question's level right in the list.
export function LevelSelect({ level, onChange, disabled, label = "Cognitive level" }) {
  const found = LEVEL_BY_VALUE[level];
  return <select aria-label={label} title="Change the cognitive level" disabled={disabled} value={level || ""} onChange={(event) => onChange(event.target.value)}
    className={`cursor-pointer appearance-none rounded-full px-2.5 py-1 text-xs font-black ring-1 ring-inset outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-wait disabled:opacity-60 ${found ? found.tone : UNTAGGED_TONE}`}>
    <option value="">Untagged</option>
    {LEVELS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
  </select>;
}

// Three big choices for the question form (required).
export function LevelPicker({ value, onChange, disabled, invalid }) {
  return <div role="radiogroup" aria-label="Cognitive level" aria-required="true" className={`grid gap-2 sm:grid-cols-3 ${invalid ? "rounded-2xl ring-2 ring-rose-300 ring-offset-2" : ""}`}>
    {LEVELS.map((level) => <label key={level.value} className={`flex cursor-pointer flex-col gap-1 rounded-2xl border-2 p-3 transition ${value === level.value ? "border-primary bg-primary-soft" : "border-slate-200 hover:border-primary-muted"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
      <input type="radio" name="cognitiveLevel" className="sr-only" checked={value === level.value} disabled={disabled} onChange={() => onChange(level.value)} />
      <span className="flex items-center gap-2 text-sm font-black text-slate-900"><span className={`h-2.5 w-2.5 rounded-full ${level.bar}`} />{level.label}</span>
      <span className="text-xs leading-5 text-slate-500">{level.hint}</span>
    </label>)}
  </div>;
}

// "Level for rows that leave it blank" in the upload screens.
export function DefaultLevelSelect({ value, onChange, disabled, className = "" }) {
  return <label className={`block ${className}`}>
    <span className="mb-1.5 block text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">Default cognitive level</span>
    <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-800 outline-none focus:border-primary disabled:opacity-60">
      <option value="">None: every row needs its own level</option>
      {LEVELS.map((level) => <option key={level.value} value={level.value}>Use {level.label} for blank cells</option>)}
    </select>
    <span className="mt-1 block text-xs text-slate-500">Fills only the empty cells. A misspelt level is always flagged.</span>
  </label>;
}
