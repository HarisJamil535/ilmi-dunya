// Question-paper engine: validates a pattern, picks questions, makes shuffled versions, and builds the paper and answer key.
// Everything here is pure (no database), so it is easy to test; the controller supplies the question bank.
const mongoose = require("mongoose");
const { fail } = require("./publishing");
const { LEVELS: COGNITIVE, LABELS: COGNITIVE_LABELS } = require("./cognitive");

const KINDS = ["mcq", "short", "long"];
const VERSION_LETTERS = ["A", "B", "C", "D"];
const MAX_SECTIONS = 8;
const MAX_QUESTIONS = 100;
const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const clean = (value, max) => String(value ?? "").replace(/\r/g, "").trim().slice(0, max);
const idOf = value => String(value?._id || value || "");
const validId = value => mongoose.isValidObjectId(value);
const round = value => Math.round(value * 100) / 100;

const FONT_KEYS = ["arial", "times", "garamond", "calibri", "cambria", "poppins"];
// A faint word or image printed behind every page.
function watermarkOf(input = {}) {
    const kind = ["text", "image"].includes(input?.kind) ? input.kind : "none";
    const imageUrl = /^\/api\/media\/images\/[a-f\d]{24}$/.test(input?.imageUrl || "") ? input.imageUrl : "";
    const words = text(input?.text, 40);
    const strength = ["light", "medium", "strong"].includes(input?.strength) ? input.strength : "light";
    if (kind === "text" && words) return { kind, text: words, imageUrl: "", strength };
    if (kind === "image" && imageUrl) return { kind, text: "", imageUrl, strength };
    return { kind: "none", text: words, imageUrl, strength };
}

// Seeded random numbers, so the same paper and version always come out the same.
function hashSeed(value) {
    let hash = 2166136261;
    for (const char of String(value)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return hash >>> 0;
}
function rng(seed) {
    let state = hashSeed(seed) || 1;
    return () => {
        state += 0x6D2B79F5;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function shuffled(list, random) {
    const items = [...list];
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

// Formulas are written with $...$ in the bank; a paper prints them as readable plain text.
function plainMath(value) {
    return String(value ?? "")
        .replace(/\$\$([\s\S]+?)\$\$/g, "$1").replace(/\$([^$\n]+?)\$/g, "$1")
        .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)").replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)")
        .replace(/\\times/g, "×").replace(/\\div/g, "÷").replace(/\\cdot/g, "·").replace(/\\pm/g, "±").replace(/\\pi/g, "π").replace(/\\theta/g, "θ")
        .replace(/\\alpha/g, "α").replace(/\\beta/g, "β").replace(/\\lambda/g, "λ").replace(/\\mu/g, "μ").replace(/\\Delta/g, "Δ").replace(/\\omega/g, "ω")
        .replace(/\\leq?/g, "≤").replace(/\\geq?/g, "≥").replace(/\\neq/g, "≠").replace(/\\approx/g, "≈").replace(/\\infty/g, "∞").replace(/\\circ/g, "°")
        .replace(/\\rightarrow|\\to/g, "→").replace(/\\left|\\right/g, "").replace(/\\,|\\;|\\ /g, " ")
        .replace(/\^\{([^{}]*)\}/g, "^($1)").replace(/_\{([^{}]*)\}/g, "_($1)").replace(/\\([a-zA-Z]+)/g, "$1");
}

// Cognitive level mix (admin only): how many questions of each FBISE level a paper should have.
// { mode: "none" | "percent" | "levels", knowledge, understanding, application (whole percents, total 100),
//   includeUntagged, perSection: { [sectionId]: { knowledge, understanding, application } } }
// "levels" is the same as "percent" with some levels at 0%: only the chosen levels are used.
function readPercents(source, label) {
    const values = {};
    let sum = 0;
    for (const level of COGNITIVE) {
        const value = Number(source?.[level] ?? 0);
        if (!Number.isFinite(value) || value < 0 || value > 100) fail(`${label}: each cognitive level must be between 0% and 100%.`);
        values[level] = Math.round(value);
        sum += values[level];
    }
    if (sum !== 100) fail(`${label}: the cognitive level percentages add up to ${sum}%, they must add up to 100%.`);
    return values;
}
// scope "paper": one mix for the whole paper (a section may still have its own); scope "sections": every
// section has its own mix (for example MCQs 30/40/30 and short questions 20/50/30).
function normalizeMix(input, sections) {
    if (!input || !["percent", "levels"].includes(input.mode)) return { mode: "none", scope: "paper", includeUntagged: false, perSection: {} };
    const scope = input.scope === "sections" ? "sections" : "paper";
    const perSection = {};
    for (const section of sections) {
        if (input.perSection?.[section.id]) perSection[section.id] = readPercents(input.perSection[section.id], `${section.name} cognitive level mix`);
        else if (scope === "sections") fail(`${section.name}: set its cognitive level mix, or choose one mix for the whole paper.`);
    }
    // With a mix per section the paper-wide numbers are not used; they are kept only if valid.
    let paper = { knowledge: 30, understanding: 30, application: 40 };
    if (scope === "paper") paper = readPercents(input, "Cognitive level mix");
    else { try { paper = readPercents(input, "Cognitive level mix"); } catch { /* not used */ } }
    return { mode: input.mode, scope, ...paper, includeUntagged: Boolean(input.includeUntagged), perSection };
}
// The mix (percentages) that applies to one section, or null when the paper has none.
function mixFor(config, section) {
    const mix = config.options?.cognitiveMix;
    if (!mix || mix.mode === "none") return null;
    return mix.perSection?.[section.id] || { knowledge: mix.knowledge, understanding: mix.understanding, application: mix.application };
}
// Shares n questions between the levels by their ideal (fractional) amounts, largest remainders first.
function shareOut(n, ideal) {
    const result = {};
    let sum = 0;
    for (const level of COGNITIVE) { result[level] = Math.max(0, Math.floor(ideal[level] + 1e-9)); sum += result[level]; }
    let diff = n - sum;
    const order = COGNITIVE.filter(level => ideal[level] > 0).sort((a, b) => (ideal[b] - result[b]) - (ideal[a] - result[a]));
    while (diff > 0 && order.length) for (const level of order) { if (diff <= 0) break; result[level] += 1; diff -= 1; }
    while (diff < 0) { const level = [...COGNITIVE].sort((a, b) => result[b] - result[a])[0]; if (result[level] <= 0) break; result[level] -= 1; diff += 1; }
    return result;
}
// How many questions of each level every section should have. The rounding left over by one section is carried to
// the next, so the paper as a whole stays close to the chosen percentages. Sections without a mix are not listed.
function levelTargets(config) {
    const out = new Map();
    const carry = Object.fromEntries(COGNITIVE.map(level => [level, 0]));
    for (const section of config.sections) {
        const pct = mixFor(config, section);
        if (!pct) continue;
        const ideal = Object.fromEntries(COGNITIVE.map(level => [level, pct[level] > 0 ? section.total * pct[level] / 100 + carry[level] : 0]));
        const counts = shareOut(section.total, ideal);
        for (const level of COGNITIVE) carry[level] = pct[level] > 0 ? ideal[level] - counts[level] : 0;
        out.set(section.id, counts);
    }
    return out;
}

// Checks a pattern and returns a clean copy. Throws a 400 with a clear message when something is wrong.
function normalizeConfig(input = {}) {
    const header = input.header || {};
    const sectionsIn = Array.isArray(input.sections) ? input.sections : [];
    if (!sectionsIn.length) fail("Add at least one section to the paper.");
    if (sectionsIn.length > MAX_SECTIONS) fail(`A paper can have at most ${MAX_SECTIONS} sections.`);
    const sections = sectionsIn.map((section, index) => {
        const kind = KINDS.includes(section.kind) ? section.kind : fail(`Choose MCQ, short or long for section ${index + 1}.`);
        const total = Number(section.total);
        if (!Number.isInteger(total) || total < 1 || total > MAX_QUESTIONS) fail(`Section ${index + 1}: use 1 to ${MAX_QUESTIONS} questions.`);
        const choice = kind !== "mcq" && Boolean(section.choice);
        let attempt = total;
        if (kind !== "mcq" && section.attempt !== undefined && section.attempt !== "") {
            attempt = Number(section.attempt);
            if (!Number.isInteger(attempt) || attempt < 1 || attempt > total) fail(`Section ${index + 1}: "attempt" must be between 1 and ${total}.`);
        }
        const marksEach = Number(section.marksEach);
        if (!(marksEach > 0) || marksEach > 100 || Math.round(marksEach * 2) !== marksEach * 2) fail(`Section ${index + 1}: marks per question must be a number like 0.5, 1, 2 or 5.`);
        return {
            id: text(section.id, 12) || `S${index + 1}`, kind,
            name: text(section.name, 40) || `Section ${String.fromCharCode(65 + index)}`,
            heading: text(section.heading, 80) || { mcq: "Multiple Choice Questions", short: "Short Questions", long: "Long Questions" }[kind],
            instructions: clean(section.instructions, 400), total, attempt, marksEach, choice,
            choiceRule: ["different", "same", "any"].includes(section.choiceRule) ? section.choiceRule : "different",
            // Optional: both sides of every OR question at the same cognitive level.
            sameLevel: choice && Boolean(section.sameLevel),
        };
    });
    if (new Set(sections.map(section => section.id)).size !== sections.length) fail("Each section needs its own id.");
    const scope = input.scope || {};
    if (!validId(scope.subject) || !validId(scope.board) || !validId(scope.class)) fail("Choose the board, class and subject.");
    const chapters = (Array.isArray(scope.chapters) ? scope.chapters : []).slice(0, 80).map(item => {
        if (!validId(item.chapter)) fail("A chosen chapter is not valid.");
        const weight = Number(item.weight ?? 1);
        const quota = {};
        for (const kind of KINDS) {
            const value = item.quota?.[kind];
            if (value !== undefined && value !== null && value !== "") quota[kind] = Math.min(Math.max(Math.floor(Number(value)) || 0, 0), MAX_QUESTIONS);
        }
        return { chapter: idOf(item.chapter), weight: weight > 0 && weight <= 100 ? weight : 1, quota, topics: (Array.isArray(item.topics) ? item.topics : []).filter(validId).map(idOf).slice(0, 200) };
    });
    if (!chapters.length) fail("Choose at least one chapter to take questions from.");
    const versions = [...new Set((Array.isArray(input.versions) ? input.versions : ["A"]).map(letter => String(letter).toUpperCase()).filter(letter => VERSION_LETTERS.includes(letter)))];
    const instructions = (Array.isArray(header.instructions) ? header.instructions : String(header.instructions || "").split("\n")).map(line => text(line, 300)).filter(Boolean).slice(0, 10);
    return {
        header: {
            schoolName: text(header.schoolName, 120), logoUrl: /^\/api\/media\/images\/[a-f\d]{24}$/.test(header.logoUrl || "") ? header.logoUrl : "",
            examName: text(header.examName, 120), subjectTitle: text(header.subjectTitle, 100), className: text(header.className, 60), date: text(header.date, 40),
            timeAllowed: text(header.timeAllowed, 40), timeObjective: text(header.timeObjective, 40), timeSubjective: text(header.timeSubjective, 40), paperCode: text(header.paperCode, 40), schemeNote: text(header.schemeNote, 120),
            instructions, showRollBoxes: header.showRollBoxes !== false, rollBoxCount: Math.min(Math.max(Number(header.rollBoxCount) || 7, 4), 12),
            showSignatures: header.showSignatures !== false, footerNote: text(header.footerNote, 120),
        },
        scope: { board: idOf(scope.board), class: idOf(scope.class), group: validId(scope.group) ? idOf(scope.group) : "", subject: idOf(scope.subject), chapters },
        sections,
        layout: {
            mode: input.layout?.mode === "tear" ? "tear" : "single",
            paper: input.layout?.paper === "Letter" ? "Letter" : "A4",
            pages: [0, 1, 2, 3, 4].includes(Number(input.layout?.pages)) ? Number(input.layout.pages) : 0,
            font: FONT_KEYS.includes(input.layout?.font) ? input.layout.font : input.layout?.font === "serif" ? "times" : "arial",
            fontSize: ["small", "normal", "large", "xl"].includes(input.layout?.fontSize) ? input.layout.fontSize : "normal",
            spacing: ["compact", "normal", "relaxed"].includes(input.layout?.spacing) ? input.layout.spacing : "normal",
            titleStyle: ["bold", "underline", "boxed"].includes(input.layout?.titleStyle) ? input.layout.titleStyle : "bold",
            watermark: watermarkOf(input.layout?.watermark),
            credit: input.layout?.credit !== false,
            bubbles: input.layout?.bubbles !== false,
            cutLine: ["back", "both", "none"].includes(input.layout?.cutLine) ? input.layout.cutLine : "back",
            subjectiveNewPage: Boolean(input.layout?.subjectiveNewPage),
        },
        versions: input.layout?.mode === "tear" ? ["A", "B"] : versions.length ? versions.sort() : ["A"],
        options: { importantFirst: input.options?.importantFirst !== false, avoidRepeats: Boolean(input.options?.avoidRepeats), difficulty: ["mixed", "easy", "hard"].includes(input.options?.difficulty) ? input.options.difficulty : "mixed", cognitiveMix: normalizeMix(input.options?.cognitiveMix, sections) },
    };
}

const sectionMarks = section => round(section.attempt * section.marksEach);
const totalMarks = config => round(config.sections.reduce((sum, section) => sum + sectionMarks(section), 0));

// Shares `total` between groups by weight, never above what each group has (a group's `cap`); leftovers go to groups with room.
function allocate(total, groups) {
    const result = new Map(groups.map(group => [group.key, 0]));
    let left = total;
    let open = groups.filter(group => group.cap > 0);
    while (left > 0 && open.length) {
        const weight = open.reduce((sum, group) => sum + group.weight, 0);
        const shares = open.map(group => ({ group, exact: left * group.weight / weight }));
        let given = 0;
        for (const { group, exact } of shares) {
            const room = group.cap - result.get(group.key);
            const take = Math.min(Math.floor(exact), room);
            result.set(group.key, result.get(group.key) + take);
            given += take;
        }
        let remainder = left - given;
        // Largest fractional parts get the last few.
        for (const { group, exact } of [...shares].sort((a, b) => (b.exact % 1) - (a.exact % 1) || b.group.weight - a.group.weight)) {
            if (remainder <= 0) break;
            if (result.get(group.key) < group.cap) { result.set(group.key, result.get(group.key) + 1); remainder -= 1; given += 1; }
        }
        left -= given;
        open = open.filter(group => result.get(group.key) < group.cap);
        if (!given) break;
    }
    return result;
}

// Picks questions for every section. `bank` holds the questions the teacher may use (already limited to the chosen scope).
// Returns { selection, warnings }; selection[sectionId] is a list of slots.
function generateSelection(config, bank, { seed = "paper", exclude = new Set(), keep = {} } = {}) {
    const random = rng(seed);
    const used = new Set(exclude);
    const selection = {};
    const warnings = [];
    const chapterInfo = new Map(config.scope.chapters.map(item => [item.chapter, item]));
    const inScope = question => {
        const info = chapterInfo.get(idOf(question.chapter));
        return Boolean(info) && (!info.topics.length || info.topics.includes(idOf(question.topic)));
    };
    const pool = bank.filter(inScope);
    // Cognitive level mix (only when the teacher chose one). Without it nothing below changes.
    const targets = levelTargets(config);
    const includeUntagged = Boolean(config.options.cognitiveMix?.includeUntagged);
    const levelOf = question => question.cognitiveLevel || "";
    const bankById = new Map(bank.map(question => [idOf(question), question]));
    const eligible = (question, section) => {
        const pct = mixFor(config, section);
        if (!pct) return true;
        const level = levelOf(question);
        return level ? pct[level] > 0 : includeUntagged;
    };
    const tallyOf = slots => {
        const counts = { knowledge: 0, understanding: 0, application: 0, untagged: 0 };
        for (const slot of slots) for (const questionId of slot.questions || []) { const question = bankById.get(idOf(questionId)); if (question) counts[levelOf(question) || "untagged"] += 1; }
        return counts;
    };
    const mixWarnings = (section, wanted, got) => {
        for (const level of COGNITIVE) {
            if (wanted[level] > got[level]) warnings.push({ sectionId: section.id, message: `${section.name}: ${COGNITIVE_LABELS[level]} needs ${wanted[level]} but only ${got[level]} could be picked (${wanted[level] - got[level]} short). Other levels filled the gap. Add more ${COGNITIVE_LABELS[level]} questions to the bank or lower its share.` });
        }
        if (got.untagged) warnings.push({ sectionId: section.id, message: `${section.name}: ${got.untagged} untagged question${got.untagged > 1 ? "s were" : " was"} used because you allowed untagged questions.` });
    };
    const rank = { easy: 0, medium: 1, hard: 2 };
    const order = list => {
        const base = config.options.importantFirst ? [...shuffled(list.filter(q => q.isImportant), random), ...shuffled(list.filter(q => !q.isImportant), random)] : shuffled(list, random);
        if (config.options.difficulty === "mixed") return base;
        const sign = config.options.difficulty === "easy" ? 1 : -1;
        return base.map((q, index) => ({ q, index })).sort((a, b) => sign * ((rank[a.q.difficulty] ?? 1) - (rank[b.q.difficulty] ?? 1)) || a.index - b.index).map(item => item.q);
    };
    // When the teacher set how many questions each chapter gives, those numbers replace the weights and are used up as sections take them.
    const quotaMaps = {};
    for (const kind of KINDS) if (config.scope.chapters.some(item => item.quota?.[kind] !== undefined)) quotaMaps[kind] = new Map(config.scope.chapters.map(item => [item.chapter, item.quota?.[kind] ?? 0]));
    const weightOf = (info, kind) => (quotaMaps[kind] ? quotaMaps[kind].get(info.chapter) ?? 0 : info.weight);
    const consume = (kind, chapter, count) => { if (quotaMaps[kind]) quotaMaps[kind].set(chapter, Math.max(0, (quotaMaps[kind].get(chapter) || 0) - count)); };
    const groupsFor = (kind, capOf) => {
        const groups = [...chapterInfo.values()].map(info => ({ key: info.chapter, weight: weightOf(info, kind), cap: capOf(info.chapter) }));
        return groups.some(group => group.weight > 0 && group.cap > 0) ? groups.filter(group => group.weight > 0) : groups.map(group => ({ ...group, weight: chapterInfo.get(group.key).weight }));
    };

    for (const section of config.sections) {
        // Slots the teacher chose by hand stay; the rest are filled automatically.
        const kept = (keep[section.id] || []).filter(slot => slot?.questions?.length);
        kept.forEach(slot => slot.questions.forEach(id => used.add(idOf(id))));
        if (section.kind === "mcq") {
            const slots = [...kept];
            let have = kept.reduce((sum, slot) => sum + slot.questions.length, 0);
            const candidates = pool.filter(q => q.contentType === "mcq" && !used.has(idOf(q)) && eligible(q, section));
            const mcqTarget = targets.get(section.id);
            const got = tallyOf(kept);
            // A scenario and its questions are one unit and are never split.
            const units = new Map();
            for (const q of candidates) {
                const key = q.scenario ? `s:${idOf(q.scenario)}` : `q:${idOf(q)}`;
                if (!units.has(key)) units.set(key, { key, chapter: idOf(q.chapter), scenario: q.scenario ? idOf(q.scenario) : "", questions: [] });
                units.get(key).questions.push(q);
            }
            const byChapter = new Map();
            for (const unit of units.values()) byChapter.set(unit.chapter, [...(byChapter.get(unit.chapter) || []), unit]);
            const need = section.total - have;
            const quota = allocate(need, groupsFor("mcq", chapter => (byChapter.get(chapter) || []).reduce((sum, unit) => sum + unit.questions.length, 0)));
            const take = (unit, limit) => {
                const questions = unit.scenario ? [...unit.questions].sort((a, b) => idOf(a).localeCompare(idOf(b))) : unit.questions;
                if (questions.length > limit) return false;
                slots.push({ scenario: unit.scenario || "", questions: questions.map(idOf) });
                questions.forEach(q => { used.add(idOf(q)); got[levelOf(q) || "untagged"] += 1; });
                consume("mcq", unit.chapter, questions.length);
                have += questions.length;
                return true;
            };
            if (mcqTarget) {
                // Level mix: always work on the level that is furthest from its target, taking its questions from the
                // chapters that still owe questions (largest first). A scenario unit counts for every level it holds.
                const lists = new Map();
                for (const unit of units.values()) for (const level of new Set(unit.questions.map(q => levelOf(q) || "untagged"))) { const key = `${unit.chapter}|${level}`; lists.set(key, [...(lists.get(key) || []), unit]); }
                for (const [key, list] of lists) lists.set(key, order(list));
                const missing = level => Math.max(0, mcqTarget[level] - got[level]);
                for (;;) {
                    if (have >= section.total) break;
                    const levels = COGNITIVE.filter(level => missing(level) > 0).sort((a, b) => missing(b) - missing(a));
                    let done = false;
                    for (const level of levels) {
                        const infos = [...chapterInfo.values()].sort((a, b) => (quota.get(b.chapter) || 0) - (quota.get(a.chapter) || 0));
                        for (const info of infos) {
                            const unit = (lists.get(`${info.chapter}|${level}`) || []).find(candidate => !candidate.taken && candidate.questions.length <= section.total - have);
                            if (!unit) continue;
                            const before = have;
                            if (take(unit, section.total - have)) { unit.taken = true; quota.set(info.chapter, Math.max(0, (quota.get(info.chapter) || 0) - (have - before))); done = true; break; }
                        }
                        if (done) break;
                    }
                    if (!done) break;
                }
            } else for (const info of chapterInfo.values()) {
                let target = quota.get(info.chapter) || 0;
                for (const unit of order(byChapter.get(info.chapter) || []).map(unit => unit)) {
                    if (target <= 0) break;
                    if (units.get(unit.key).taken) continue;
                    if (take(unit, target)) { units.get(unit.key).taken = true; target -= unit.questions.length; }
                }
            }
            // Chapters that could not give their share are topped up from the rest.
            if (have < section.total) {
                for (const unit of order([...units.values()].filter(unit => !unit.taken))) {
                    if (have >= section.total) break;
                    if (take(unit, section.total - have)) unit.taken = true;
                }
            }
            if (have < section.total) warnings.push({ sectionId: section.id, message: `${section.name}: only ${have} of ${section.total} MCQs are available in the chosen chapters${mcqTarget ? " for the chosen cognitive levels" : ""}. Add more chapters or lower the number.` });
            if (mcqTarget) mixWarnings(section, mcqTarget, tallyOf(slots));
            selection[section.id] = slots;
        } else {
            const wantType = section.kind === "short" ? "short_question" : "long_question";
            const per = section.choice ? 2 : 1;
            const rule = section.choice ? section.choiceRule : "any";
            const slots = [...kept];
            const candidates = pool.filter(q => q.contentType === wantType && !used.has(idOf(q)) && eligible(q, section));
            const writtenTarget = targets.get(section.id);
            const byChapter = new Map();
            for (const q of candidates) byChapter.set(idOf(q.chapter), [...(byChapter.get(idOf(q.chapter)) || []), q]);
            const need = section.total - slots.length;
            const spread = rule === "different" && chapterInfo.size > 1;
            // Chapters give questions one by one; for "same chapter" pairs they give them two at a time.
            const unit = rule === "same" ? 2 : 1;
            const wanted = need * per;
            const quota = allocate(Math.floor(wanted / unit), groupsFor(section.kind, chapter => Math.floor(Math.min((byChapter.get(chapter) || []).length, spread ? need : Infinity) / unit)));
            const chosen = [];
            if (writtenTarget) {
                // Level mix: every slot holds `per` questions, so each level's target is scaled by it.
                const got = tallyOf(slots);
                const goal = Object.fromEntries(COGNITIVE.map(level => [level, writtenTarget[level] * per]));
                const lists = new Map();
                for (const [chapterId, list] of byChapter) for (const level of new Set(list.map(q => levelOf(q) || "untagged"))) lists.set(`${chapterId}|${level}`, order(list.filter(q => (levelOf(q) || "untagged") === level)));
                const owed = new Map([...chapterInfo.keys()].map(chapterId => [chapterId, (quota.get(chapterId) || 0) * unit]));
                const missing = level => Math.max(0, goal[level] - got[level]);
                for (;;) {
                    if (chosen.length >= wanted) break;
                    const levels = COGNITIVE.filter(level => missing(level) > 0).sort((a, b) => missing(b) - missing(a));
                    let done = false;
                    for (const level of levels) {
                        const chapters = [...chapterInfo.keys()].sort((a, b) => (owed.get(b) || 0) - (owed.get(a) || 0));
                        for (const chapterId of chapters) {
                            const list = lists.get(`${chapterId}|${level}`) || [];
                            const picked = list.shift();
                            if (!picked) continue;
                            const own = byChapter.get(chapterId) || [];
                            own.splice(own.indexOf(picked), 1);
                            chosen.push(picked);
                            got[level] += 1;
                            owed.set(chapterId, Math.max(0, (owed.get(chapterId) || 0) - 1));
                            consume(section.kind, chapterId, 1);
                            done = true;
                            break;
                        }
                        if (done) break;
                    }
                    if (!done) break;
                }
            } else for (const info of chapterInfo.values()) {
                const list = order(byChapter.get(info.chapter) || []);
                const count = (quota.get(info.chapter) || 0) * unit;
                chosen.push(...list.splice(0, count));
                consume(section.kind, info.chapter, count);
                byChapter.set(info.chapter, list);
            }
            // Top up from what is left, taking from the chapters with the most questions so pairs can still differ.
            while (chosen.length < wanted) {
                const richest = [...byChapter.entries()].filter(([, list]) => list.length).sort((x, y) => y[1].length - x[1].length)[0];
                if (!richest) break;
                const picked = richest[1].shift();
                chosen.push(picked);
                consume(section.kind, richest[0], 1);
            }
            // Makes OR pairs from a list of questions, following the chapter rule. Returns the pairs, how many had to
            // break the "different chapters" rule, and what is left over.
            const pairUp = (list) => {
                const groups = [];
                let crossed = 0;
                const rest = [];
                if (rule === "different") {
                    const pools = new Map();
                    for (const q of list) pools.set(idOf(q.chapter), [...(pools.get(idOf(q.chapter)) || []), q]);
                    const left = () => [...pools.values()].filter(items => items.length);
                    // Always pair the two chapters with the most questions left; this keeps every pair apart whenever that is possible.
                    while (left().length >= 2) {
                        const [first, second] = shuffled(left(), random).sort((x, y) => y.length - x.length);
                        groups.push(random() < 0.5 ? [first.pop(), second.pop()] : [second.pop(), first.pop()]);
                    }
                    const leftover = left().flat();
                    while (leftover.length >= 2) { groups.push([leftover.pop(), leftover.pop()]); crossed += 1; }
                    rest.push(...leftover);
                } else if (rule === "same") {
                    const pools = new Map();
                    for (const q of list) pools.set(idOf(q.chapter), [...(pools.get(idOf(q.chapter)) || []), q]);
                    const leftover = [];
                    for (const items of pools.values()) { while (items.length >= 2) groups.push([items.pop(), items.pop()]); leftover.push(...items); }
                    while (leftover.length >= 2) groups.push([leftover.pop(), leftover.pop()]);
                    rest.push(...leftover);
                } else { const mixed = shuffled(list, random); while (mixed.length >= 2) groups.push([mixed.pop(), mixed.pop()]); rest.push(...mixed); }
                return { groups, crossed, rest };
            };
            const groups = [];
            let crossed = 0;
            let unmatched = 0;
            if (per === 1) chosen.forEach(q => groups.push([q]));
            else if (section.sameLevel) {
                // Both sides of every OR question at the same cognitive level. Each question gets a partner of its own
                // level, from a different chapter when the chapter rule asks for it: first among the picked questions,
                // then among those not picked yet.
                const levelKey = q => levelOf(q) || "untagged";
                const fits = (a, b) => (rule !== "different" || idOf(a.chapter) !== idOf(b.chapter)) && (rule !== "same" || idOf(a.chapter) === idOf(b.chapter));
                const spare = [...byChapter.values()].flat();
                const pairLevel = (picked, extra, wanted) => {
                    const pool = [...picked];
                    while (wanted > 0 && (pool.length || extra.length)) {
                        const fromExtra = !pool.length;
                        const a = fromExtra ? extra.shift() : pool.shift();
                        if (fromExtra) consume(section.kind, idOf(a.chapter), 1);
                        let list = pool, index = pool.findIndex(q => fits(a, q));
                        if (index < 0) { list = extra; index = extra.findIndex(q => fits(a, q)); }
                        if (index < 0) {
                            if (pool.length) { list = pool; index = 0; } else if (extra.length) { list = extra; index = 0; } else { unmatched += 1; break; }
                            if (rule === "different") crossed += 1;
                        }
                        const [b] = list.splice(index, 1);
                        if (list === extra) consume(section.kind, idOf(b.chapter), 1);
                        groups.push(random() < 0.5 ? [a, b] : [b, a]);
                        wanted -= 1;
                    }
                };
                const levels = [...new Set(chosen.map(levelKey))];
                for (const level of levels) {
                    const picked = chosen.filter(q => levelKey(q) === level);
                    const extra = spare.filter(q => levelKey(q) === level);
                    pairLevel(picked, extra, Math.ceil(picked.length / 2));
                    // What this level did not use stays available below.
                    spare.splice(0, spare.length, ...spare.filter(q => levelKey(q) !== level || extra.includes(q)));
                }
                // Still short of OR questions: make more same-level pairs from what is left, level by level.
                for (const level of [...new Set(spare.map(levelKey))]) {
                    if (groups.length >= need) break;
                    pairLevel([], spare.filter(q => levelKey(q) === level), need - groups.length);
                }
                if (unmatched && groups.length < need) warnings.push({ sectionId: section.id, message: `${section.name}: some questions had no partner of the same cognitive level for their OR question. Add questions of that level or turn off "same cognitive level".` });
            } else {
                const made = pairUp(chosen);
                groups.push(...made.groups);
                crossed += made.crossed;
            }
            if (crossed) warnings.push({ sectionId: section.id, message: `${section.name}: ${crossed} OR pair${crossed > 1 ? "s" : ""} could not use different chapters. Choose more chapters or give each chapter fewer questions.` });
            for (const group of shuffled(groups, random).slice(0, need)) { slots.push({ questions: group.map(idOf) }); group.forEach(q => used.add(idOf(q))); }
            if (slots.length < section.total) warnings.push({ sectionId: section.id, message: `${section.name}: only ${slots.length} of ${section.total} ${section.kind} questions${section.choice ? " (with choices)" : ""} are available in the chosen chapters.` });
            if (writtenTarget) mixWarnings(section, Object.fromEntries(COGNITIVE.map(level => [level, writtenTarget[level] * per])), tallyOf(slots));
            selection[section.id] = slots;
        }
    }
    return { selection, warnings };
}

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi", "xvii", "xviii", "xix", "xx"];
const roman = number => ROMAN[number - 1] || String(number);
const WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen"];
const words = number => WORDS[number] || String(number);
const titleOf = (section, count) => `${section.name} (Marks ${section.marksEach} x ${count} = ${round(section.marksEach * count)})`;
// The time lines printed in the header: separate times for the objective and subjective parts, or one overall time.
const timeLinesOf = header => {
    const parts = [header.timeObjective && `Objective Time: ${header.timeObjective}`, header.timeSubjective && `Subjective Time: ${header.timeSubjective}`].filter(Boolean);
    return parts.length ? parts : header.timeAllowed ? [`Time Allowed: ${header.timeAllowed}`] : [];
};
const keepsOrder = option => /(all|none|both|neither)\s+of\s+(the\s+)?(above|these)|^(all|none)\b|both\s+[a-d]\s+and\s+[a-d]/i.test(option?.text || "");

// The paper as it will be printed: numbered questions, marks lines and (for MCQs) the answer key.
// The first version keeps the picked order; later versions shuffle MCQ order and options.
function buildPaper(config, selection, questions, letter = "A", { seed = "paper", scenarios = {} } = {}) {
    const byId = new Map(questions.map(q => [idOf(q), q]));
    const random = rng(`${seed}:${letter}`);
    const shuffle = letter !== (config.versions[0] || "A");
    const key = [];
    let missing = 0;
    const sections = config.sections.map(section => {
        const slots = (selection[section.id] || []).map(slot => ({ ...slot, questions: slot.questions.filter(id => byId.has(id)) })).filter(slot => slot.questions.length);
        missing += (selection[section.id] || []).reduce((sum, slot) => sum + slot.questions.length, 0) - slots.reduce((sum, slot) => sum + slot.questions.length, 0);
        const items = [];
        if (section.kind === "mcq") {
            let ordered = slots.map(slot => ({ ...slot, questions: shuffle ? shuffled(slot.questions, random) : slot.questions }));
            if (shuffle) ordered = shuffled(ordered, random);
            let number = 0;
            for (const slot of ordered) {
                if (slot.scenario && slots.length) {
                    const scenario = scenarios[slot.scenario];
                    items.push({ type: "scenario", title: plainMath(scenario?.title || "Scenario"), text: plainMath(scenario?.scenarioText || ""), from: number + 1, to: number + slot.questions.length });
                }
                for (const id of slot.questions) {
                    const q = byId.get(id);
                    number += 1;
                    let options = (q.options || []).map(option => ({ key: option.key, text: plainMath(option.text), correct: option.key === q.correctOption }));
                    if (shuffle && !options.some(keepsOrder)) options = shuffled(options, random);
                    // Options are relabelled A, B, C, D in print order.
                    options = options.map((option, index) => ({ ...option, key: String.fromCharCode(65 + index) }));
                    const answer = options.find(option => option.correct)?.key || "";
                    key.push({ no: number, answer });
                    items.push({ type: "mcq", id: idOf(q), no: number, text: plainMath(q.questionText), options: options.map(({ key: k, text: t }) => ({ key: k, text: t })), answer, image: q.imageUrls?.[0] || "", important: Boolean(q.isImportant) });
                }
            }
            const prompt = config.layout.bubbles ? `Fill the relevant bubble against each question. Each part carries ${section.marksEach} ${section.marksEach === 1 ? "mark" : "marks"}.` : `Choose the correct option for each question. Each part carries ${section.marksEach} ${section.marksEach === 1 ? "mark" : "marks"}.`;
            return { ...section, marks: sectionMarks(section), title: titleOf(section, section.total), prompt, number: 0, items };
        }
        let writtenSlots = slots;
        if (shuffle) writtenSlots = shuffled(slots, random).map(slot => ({ ...slot, questions: slot.questions.length > 1 && random() < 0.5 ? [...slot.questions].reverse() : slot.questions }));
        writtenSlots.forEach((slot, index) => items.push({ type: "written", no: index + 1, label: section.kind === "short" ? roman(index + 1) : String(index + 1), marks: section.marksEach, alternatives: slot.questions.map(id => ({ id: idOf(id), text: plainMath(byId.get(id).questionText), important: Boolean(byId.get(id).isImportant) })) }));
        const prompt = section.attempt === section.total ? "Answer all the following questions." : `Answer any ${words(section.attempt)} of the following questions.`;
        return { ...section, marks: sectionMarks(section), title: titleOf(section, section.attempt), prompt, number: 0, items };
    });
    sections.forEach((section, index) => { section.number = index + 1; section.prompt = `Q${index + 1}. ${section.prompt}`; if (section.instructions) section.prompt += ` ${section.instructions}`; });
    return { version: letter, timeLines: timeLinesOf(config.header), versionCount: config.versions.length, header: config.header, layout: config.layout, totalMarks: totalMarks(config), sections, key, missing };
}

// The style options every paper type shares: page size, font, spacing, title style and watermark.
const styleOf = (layout = {}) => ({
    paper: layout.paper === "Letter" ? "Letter" : "A4",
    pages: [0, 1, 2, 3, 4].includes(Number(layout.pages)) ? Number(layout.pages) : 0,
    font: FONT_KEYS.includes(layout.font) ? layout.font : layout.font === "serif" ? "times" : "arial",
    fontSize: ["small", "normal", "large", "xl"].includes(layout.fontSize) ? layout.fontSize : "normal",
    spacing: ["compact", "normal", "relaxed"].includes(layout.spacing) ? layout.spacing : "normal",
    titleStyle: ["bold", "underline", "boxed"].includes(layout.titleStyle) ? layout.titleStyle : "bold",
    watermark: watermarkOf(layout.watermark),
    credit: layout.credit !== false,
});

module.exports = { levelTargets, mixFor, styleOf, hashSeed, normalizeConfig, generateSelection, buildPaper, allocate, plainMath, rng, shuffled, totalMarks, sectionMarks, KINDS, VERSION_LETTERS, MAX_QUESTIONS };
