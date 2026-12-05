// Cognitive level mix of a paper: the numbers shown live while the teacher sets it up and picks questions.
// ADMIN ONLY. The targets are worked out exactly like the server does it (server/src/services/paperEngine.js),
// and client/tests/cognitive-mix.test.mjs checks that the two agree.
export const COGNITIVE = ["knowledge", "understanding", "application"];
export const KINDS = ["mcq", "short", "long"];
const round1 = (value) => Math.round(value * 10) / 10;

// scope "paper": one mix for the whole paper; "sections": every section has its own mix.
export const defaultMix = () => ({ mode: "none", scope: "paper", knowledge: 30, understanding: 30, application: 40, includeUntagged: false, perSection: {} });
// Old papers have no mix: they behave as "no mix".
export const mixOf = (config) => ({ ...defaultMix(), ...(config?.options?.cognitiveMix || {}) });
export const mixActive = (mix) => Boolean(mix) && mix.mode !== "none";
const total = (pct) => COGNITIVE.reduce((sum, level) => sum + (Number(pct?.[level]) || 0), 0);
export const percentsTotal = total;
// The mix is usable when the paper-wide percentages (and any section's own) add up to 100.
export const mixProblem = (mix, sections = []) => {
  if (!mixActive(mix)) return "";
  if (mix.scope === "sections") {
    for (const section of sections) {
      const own = mix.perSection?.[section.id];
      if (!own) return `${section.name}: set its cognitive level mix.`;
      if (total(own) !== 100) return `${section.name}: its cognitive levels add up to ${total(own)}%. They must add up to 100%.`;
    }
    return "";
  }
  if (total(mix) !== 100) return `The cognitive level percentages add up to ${total(mix)}%. They must add up to 100%.`;
  for (const [id, pct] of Object.entries(mix.perSection || {})) {
    const name = sections.find((section) => section.id === id)?.name || "A section";
    if (total(pct) !== 100) return `${name}: its own cognitive mix adds up to ${total(pct)}%. It must add up to 100%.`;
  }
  return "";
};
export const percentsFor = (mix, sectionId) => (mix.perSection?.[sectionId] ? mix.perSection[sectionId] : mix);

function shareOut(n, ideal) {
  const result = {};
  let sum = 0;
  for (const level of COGNITIVE) { result[level] = Math.max(0, Math.floor(ideal[level] + 1e-9)); sum += result[level]; }
  let diff = n - sum;
  const order = COGNITIVE.filter((level) => ideal[level] > 0).sort((a, b) => (ideal[b] - result[b]) - (ideal[a] - result[a]));
  while (diff > 0 && order.length) for (const level of order) { if (diff <= 0) break; result[level] += 1; diff -= 1; }
  while (diff < 0) { const level = [...COGNITIVE].sort((a, b) => result[b] - result[a])[0]; if (result[level] <= 0) break; result[level] -= 1; diff += 1; }
  return result;
}

// How many questions (slots) of each level every section gets. Rounding left over by one section is carried to the next.
export function levelTargets(config) {
  const mix = mixOf(config);
  const out = new Map();
  if (!mixActive(mix) || mixProblem(mix, config.sections)) return out;
  const carry = Object.fromEntries(COGNITIVE.map((level) => [level, 0]));
  for (const section of config.sections) {
    const pct = percentsFor(mix, section.id);
    const ideal = Object.fromEntries(COGNITIVE.map((level) => [level, pct[level] > 0 ? section.total * pct[level] / 100 + carry[level] : 0]));
    const counts = shareOut(section.total, ideal);
    for (const level of COGNITIVE) carry[level] = pct[level] > 0 ? ideal[level] - counts[level] : 0;
    out.set(section.id, counts);
  }
  return out;
}

const perSlot = (section) => (section.kind !== "mcq" && section.choice ? 2 : 1);
// Marks one printed question is worth towards the paper's total.
export const marksPerQuestion = (section) => (section.kind === "mcq" ? section.marksEach : (section.marksEach * section.attempt) / Math.max(1, section.total) / perSlot(section));

// The plan: per section and for the whole paper, questions and marks of each level.
export function plan(config) {
  const targets = levelTargets(config);
  const sections = config.sections.map((section) => {
    const counts = targets.get(section.id);
    if (!counts) return { section, counts: null };
    const per = perSlot(section);
    const questions = Object.fromEntries(COGNITIVE.map((level) => [level, counts[level] * per]));
    const marks = Object.fromEntries(COGNITIVE.map((level) => [level, round1(questions[level] * marksPerQuestion(section))]));
    return { section, counts, questions, marks };
  });
  const totals = Object.fromEntries(COGNITIVE.map((level) => [level, { questions: 0, marks: 0 }]));
  for (const row of sections) if (row.counts) for (const level of COGNITIVE) { totals[level].questions += row.questions[level]; totals[level].marks = round1(totals[level].marks + row.marks[level]); }
  const allMarks = round1(Object.values(totals).reduce((sum, item) => sum + item.marks, 0));
  const allQuestions = Object.values(totals).reduce((sum, item) => sum + item.questions, 0);
  return { sections, totals, allMarks, allQuestions, active: targets.size > 0 };
}

// What the paper still needs from the bank, per kind and level: slots x questions per slot.
export function needsByKind(config) {
  const targets = levelTargets(config);
  const out = Object.fromEntries(KINDS.map((kind) => [kind, Object.fromEntries(COGNITIVE.map((level) => [level, 0]))]));
  for (const section of config.sections) {
    const counts = targets.get(section.id);
    if (!counts) continue;
    for (const level of COGNITIVE) out[section.kind][level] += counts[level] * perSlot(section);
  }
  return out;
}

// Questions the bank has in the chosen chapters (and topics, if only some are ticked), per kind and level.
export function availability(config, outline) {
  const out = Object.fromEntries(KINDS.map((kind) => [kind, { knowledge: 0, understanding: 0, application: 0, untagged: 0 }]));
  for (const item of config.scope?.chapters || []) {
    const chapter = outline?.chapters?.find((entry) => entry._id === item.chapter);
    if (!chapter) continue;
    const sources = item.topics?.length ? (chapter.topics || []).filter((topic) => item.topics.includes(topic._id)) : [chapter];
    for (const source of sources) for (const level of [...COGNITIVE, "untagged"]) for (const kind of KINDS) out[kind][level] += source.levels?.[level]?.[kind] || 0;
  }
  return out;
}

// Levels the bank cannot cover: [{ kind, level, need, have, missing }]. Untagged questions only help when allowed.
export function shortages(config, outline) {
  const mix = mixOf(config);
  const need = needsByKind(config);
  const have = availability(config, outline);
  const list = [];
  for (const kind of KINDS) {
    let spare = mix.includeUntagged ? have[kind].untagged : 0;
    for (const level of COGNITIVE) {
      if (need[kind][level] > have[kind][level]) {
        const gap = need[kind][level] - have[kind][level];
        const covered = Math.min(gap, spare);
        spare -= covered;
        if (gap - covered > 0) list.push({ kind, level, need: need[kind][level], have: have[kind][level] + covered, missing: gap - covered, untaggedUsed: covered });
      }
    }
  }
  return list;
}

// What the paper really has right now, from the picked questions: counts and marks per level.
export function balance(config, selection, questions) {
  const counts = { knowledge: 0, understanding: 0, application: 0, untagged: 0 };
  const marks = { knowledge: 0, understanding: 0, application: 0, untagged: 0 };
  for (const section of config.sections) {
    for (const slot of selection[section.id] || []) for (const id of slot.questions || []) {
      const level = questions[id]?.cognitiveLevel || "untagged";
      counts[level] += 1;
      marks[level] += marksPerQuestion(section);
    }
  }
  for (const level of Object.keys(marks)) marks[level] = round1(marks[level]);
  const all = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { counts, marks, all, allMarks: round1(Object.values(marks).reduce((sum, value) => sum + value, 0)) };
}
