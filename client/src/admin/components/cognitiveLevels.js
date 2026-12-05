// FBISE cognitive levels for questions. ADMIN ONLY: this file lives under admin/ on purpose, and the
// server never sends the level to students. Do not import it from student or shared code.
export const LEVELS = [
  { value: "knowledge", label: "Knowledge", hint: "Recall: define, state, list, name", tone: "bg-sky-50 text-sky-700 ring-sky-200", bar: "bg-sky-500" },
  { value: "understanding", label: "Understanding", hint: "Explain, describe, compare, why or how", tone: "bg-amber-50 text-amber-800 ring-amber-200", bar: "bg-amber-500" },
  { value: "application", label: "Application", hint: "Solve, calculate, design, justify, use in a new situation", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200", bar: "bg-emerald-500" },
];
export const LEVEL_BY_VALUE = Object.fromEntries(LEVELS.map((level) => [level.value, level]));
export const LEVEL_OPTIONS = LEVELS.map(({ value, label }) => ({ value, label }));
export const UNTAGGED_TONE = "bg-slate-100 text-slate-500 ring-slate-200";

