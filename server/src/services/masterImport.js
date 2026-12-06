const JSZip = require("jszip");
const mongoose = require("mongoose");
const readXlsxFile = require("read-excel-file/node").default;
const writeXlsxFile = require("write-excel-file/node");
const Chapter = require("../models/Chapter");
const Topic = require("../models/Topic");
const Question = require("../models/Question");
const curriculum = require("./curriculumImport");
const bank = require("../controllers/questionBankController");

// "Chapter pack": everything for one chapter in a single upload.
//   * one Excel workbook with a tab per kind (Topics, MCQs, Scenario MCQs, Short Questions, Long Questions), or
//   * a ZIP of separate Excel files, or several Excel files chosen together (one per kind).
// New topics are added first; every question then goes to the topic written in its Topic cell. Whatever is
// missing is skipped: a missing tab or file, a blank row, a row with a problem, anything already saved.
// Nothing is saved until the admin confirms the preview (the same files are sent again with save=1).
const MAX_QUESTIONS = 3000;
const MAX_SHEETS = 60;
const MAX_UNZIPPED = 40 * 1024 * 1024;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

const KINDS = [
    { kind: "topics", label: "Topics", tab: "Topics", file: "1 Topics.xlsx" },
    { kind: "standard_mcq", label: "MCQs", tab: "MCQs", file: "2 MCQs.xlsx" },
    { kind: "scenario_mcq", label: "Scenario MCQs", tab: "Scenario MCQs", file: "3 Scenario MCQs.xlsx" },
    { kind: "short_question", label: "Short questions", tab: "Short Questions", file: "4 Short Questions.xlsx" },
    { kind: "long_question", label: "Long questions", tab: "Long Questions", file: "5 Long Questions.xlsx" },
];
const QUESTION_KINDS = KINDS.slice(1).map((k) => k.kind);
const WRITTEN = new Set(["short_question", "long_question"]);

const text = (v) => (v instanceof Date || v === null || v === undefined ? "" : String(v).replace(/\r\n?/g, "\n").trim());
const key = (v) => text(v).replace(/\s+/g, " ").toLowerCase();
const headerKey = (v) => key(v).replace(/[^a-z]/g, "");
const isExample = (v) => /^example\s*[:：]/i.test(text(v));

// ---- which kind a tab or file holds ----
function kindFromName(name) {
    const words = ` ${String(name || "").toLowerCase().replace(/\.[a-z0-9]{2,4}$/, "").replace(/[^a-z]+/g, " ")} `;
    if (/ (instructions?|guide|read ?me|help|notes?|how to)( |$)/.test(words)) return "ignore";
    if (/ (scenarios?|case|passage)/.test(words)) return "scenario_mcq";
    if (/ (short|sq|sqs)( |$)/.test(words)) return "short_question";
    if (/ (long|lq|lqs|essay)( |$)/.test(words)) return "long_question";
    if (/ (mcq|mcqs|objective|multiple)/.test(words)) return "standard_mcq";
    if (/ topics?( |$)/.test(words)) return "topics";
    return null;
}

// ---- column headings, matched loosely: "Option A", "optionA", "OPTION  A" all work ----
const QUESTION_FIELDS = {
    topic: ["topic"],
    scenarioTitle: ["scenariotitle", "title"],
    scenarioText: ["scenariotext", "scenario", "passage", "casestudy"],
    question: ["question", "questiontext", "mcq"],
    optionA: ["optiona", "a"], optionB: ["optionb", "b"], optionC: ["optionc", "c"], optionD: ["optiond", "d"],
    correct: ["correctanswer", "correctoption", "correct", "answer", "ans", "key"],
    cognitiveLevel: ["cognitivelevel", "cognitive", "bloom"],
    explanation: ["explanation", "reason", "solution"],
    difficulty: ["difficulty", "level"],
    important: ["important", "imp"],
    language: ["language", "lang"],
};
const matches = (h, alias) => h === alias || (alias.length > 3 && h.startsWith(alias));
function mapHeaders(row) {
    const headers = row.map(headerKey);
    const used = new Set();
    const columns = {};
    for (const [field, aliases] of Object.entries(QUESTION_FIELDS)) {
        const index = headers.findIndex((h, i) => h && h.length <= 30 && !used.has(i) && aliases.some((alias) => matches(h, alias)));
        if (index >= 0) { columns[field] = index; used.add(index); }
    }
    return columns;
}
function findHeader(matrix) {
    for (let i = 0; i < Math.min(matrix.length, 15); i++) {
        const columns = mapHeaders(matrix[i] || []);
        if (columns.question !== undefined) return { index: i, columns };
    }
    return null;
}
// What a sheet with an unhelpful name (Sheet1) holds, judged from its headings.
function kindFromHeaders(matrix) {
    const header = findHeader(matrix);
    if (header) {
        const c = header.columns;
        if (c.optionA !== undefined && c.optionB !== undefined) return c.scenarioText !== undefined ? "scenario_mcq" : "standard_mcq";
        return null;
    }
    const topics = matrix.slice(0, 15).some((row) => (row || []).some((cell) => headerKey(cell) === "topicname"));
    return topics ? "topics" : null;
}

const letterOf = (value, row) => {
    const raw = text(value);
    const m = /^\(?\s*(?:option\s*)?([a-d])\s*[).:]?$/i.exec(raw);
    if (m) return m[1].toUpperCase();
    if (/^[1-4]$/.test(raw)) return "ABCD"[Number(raw) - 1];
    const byText = ["A", "B", "C", "D"].find((letter) => row[`option${letter}`] && key(row[`option${letter}`]) === key(raw));
    return byText || raw.toUpperCase();
};
const truthy = (v) => /^(y|yes|true|1|important|✓|✔|x)$/i.test(text(v));
const detectLanguage = (...values) => (/[؀-ۿ]/.test(values.join(" ")) ? "ur" : "en");

// Reads the question rows of one tab. A blank Topic cell takes the topic above it (a merged cell only
// holds its value in the first row), and in scenario tabs a blank Scenario cell takes the passage above.
function readQuestionRows(matrix, kind, source) {
    const header = findHeader(matrix);
    if (!header) return { rows: [], problem: `${source}: the heading row was not found. Keep the headings of the sample file (Topic, Question…).` };
    const rows = [];
    let lastTopic = "", lastTitle = "", lastScenario = "";
    matrix.slice(header.index + 1).forEach((cells, i) => {
        const get = (field) => (header.columns[field] !== undefined ? text(cells?.[header.columns[field]]) : "");
        const row = { source, line: header.index + i + 2, topic: get("topic"), question: get("question") };
        for (const field of ["scenarioTitle", "scenarioText", "optionA", "optionB", "optionC", "optionD", "correct", "cognitiveLevel", "explanation", "difficulty", "important", "language"]) row[field] = get(field);
        const any = Object.entries(row).some(([k, v]) => !["source", "line"].includes(k) && v);
        if (!any || isExample(row.question)) return;
        if (!row.topic && lastTopic) row.topic = lastTopic; else if (row.topic) lastTopic = row.topic;
        if (kind === "scenario_mcq") {
            if (row.scenarioText) { lastScenario = row.scenarioText; lastTitle = row.scenarioTitle; }
            else if (row.question) { row.scenarioText = lastScenario; row.scenarioTitle = row.scenarioTitle || lastTitle; }
            if (row.scenarioText && !row.scenarioTitle) row.scenarioTitle = row.scenarioText.replace(/\s+/g, " ").slice(0, 60).trim();
        }
        rows.push(row);
    });
    return { rows };
}

// ---- open the uploaded files: .xlsx workbooks, or .zip folders of them ----
async function openFiles(files) {
    const notes = [];
    const workbooks = [];
    let unzipped = 0;
    for (const file of files) {
        const name = String(file.originalname || file.name || "file");
        if (/\.zip$/i.test(name)) {
            let zip;
            try { zip = await JSZip.loadAsync(file.buffer); } catch { notes.push(`${name} could not be opened as a ZIP file.`); continue; }
            for (const entry of Object.values(zip.files)) {
                const base = entry.name.split("/").pop();
                if (entry.dir || entry.name.startsWith("__MACOSX") || base.startsWith(".") || base.startsWith("~$")) continue;
                if (!/\.xlsx$/i.test(base)) { if (!/\.(txt|md|pdf)$/i.test(base)) notes.push(`${name} › ${base} is not an Excel (.xlsx) file, so it was skipped.`); continue; }
                unzipped += entry._data?.uncompressedSize || 0;
                if (unzipped > MAX_UNZIPPED) fail("The ZIP file is too large once opened. Upload up to 40 MB of Excel files at a time.");
                workbooks.push({ label: `${name} › ${base}`, base, buffer: await entry.async("nodebuffer") });
            }
        } else if (/\.xlsx$/i.test(name)) workbooks.push({ label: name, base: name, buffer: file.buffer });
        else notes.push(`${name} is not an Excel (.xlsx) or ZIP file, so it was skipped.`);
    }
    if (!workbooks.length) fail("Choose an Excel file (.xlsx) or a ZIP of Excel files. Download the template to see the layout.");
    const found = Object.fromEntries(KINDS.map((k) => [k.kind, []]));
    let sheetCount = 0;
    for (const workbook of workbooks) {
        let sheets;
        try { sheets = await readXlsxFile(workbook.buffer); } catch { notes.push(`${workbook.label} could not be read as an Excel file.`); continue; }
        for (const sheet of sheets) {
            if (++sheetCount > MAX_SHEETS) fail("Too many sheets. Upload up to 60 sheets at a time.");
            const matrix = (sheet.data || []).filter((row) => Array.isArray(row));
            if (!matrix.some((row) => row.some((cell) => text(cell)))) continue; // an empty tab
            const label = sheets.length > 1 ? `${workbook.label} › ${sheet.sheet}` : workbook.label;
            let kind = kindFromName(sheet.sheet);
            if (!kind && sheets.length === 1) kind = kindFromName(workbook.base);
            if (!kind || kind === "ignore") kind = kind === "ignore" ? "ignore" : kindFromHeaders(matrix);
            if (kind === "ignore") continue;
            if (!kind) { notes.push(`${label}: could not tell what it holds, so it was skipped. Name the tab Topics, MCQs, Scenario MCQs, Short Questions or Long Questions.`); continue; }
            found[kind].push({ label, matrix });
        }
    }
    return { found, notes };
}

// ---- finding the topic a question belongs to ----
const normNumber = (value) => String(value ?? "").trim().replace(/^(topic|t)\s*/i, "").replace(/\s*[.\-_]\s*/g, ".").replace(/\.+$/, "").split(".").map((p) => (/^\d+$/.test(p) ? String(Number(p)) : p.toLowerCase())).join(".");
function topicFinder(known) {
    const byNumber = new Map(known.map((t) => [normNumber(t.number), t]));
    const byName = new Map(known.map((t) => [key(t.name), t]));
    return (raw) => {
        const value = text(raw);
        const m = /^(?:topic|t)?\s*(\d+(?:\s*[.\-_]\s*\d+)*)\s*(?:[:.)\-–]\s*)?(.*)$/i.exec(value);
        if (m) { const found = byNumber.get(normNumber(m[1])); if (found) return found; }
        const k = key(value);
        if (byName.has(k)) return byName.get(k);
        return known.find((t) => key(t.name).length > 3 && (k.includes(key(t.name)) || key(t.name).includes(k))) || null;
    };
}

// ---- the plan: what would be added, skipped, or needs fixing ----
async function plan({ found, notes }, chapter, known, { topicRows, defaults = {} }) {
    const sections = [];
    const problems = (items) => items.filter((i) => i.status !== "new").slice(0, 300);

    // Topics
    const topicSection = { kind: "topics", label: "Topics", present: found.topics.length > 0, sources: found.topics.map((s) => s.label), total: 0, add: 0, skipped: 0, errors: 0, problems: [] };
    topicSection.total = topicRows.items.length;
    topicSection.add = topicRows.items.filter((i) => i.status === "new").length;
    topicSection.skipped = topicRows.items.filter((i) => i.status === "exists").length;
    topicSection.errors = topicRows.items.filter((i) => i.status === "error").length;
    topicSection.problems = problems(topicRows.items);
    sections.push(topicSection);

    // Questions
    const findTopic = topicFinder(known);
    const saved = await Question.find({ chapter: chapter._id, status: { $ne: "archived" } }).select("questionText topic contentType").lean();
    const pool = (kind) => (WRITTEN.has(kind) ? kind : "mcq");
    const seen = new Set(saved.map((q) => `${q.contentType === "mcq" ? "mcq" : q.contentType}|${q.topic ? String(q.topic) : "-"}|${bank.questionKey(q.questionText)}`));
    const toSave = [];
    let total = 0;
    for (const { kind, label } of KINDS.slice(1)) {
        const section = { kind, label, present: found[kind].length > 0, sources: found[kind].map((s) => s.label), total: 0, add: 0, skipped: 0, errors: 0, problems: [] };
        const items = [];
        for (const source of found[kind]) {
            const read = readQuestionRows(source.matrix, kind, source.label);
            if (read.problem) { items.push({ source: source.label, line: 0, text: "", status: "error", message: read.problem.replace(`${source.label}: `, "") }); continue; }
            for (const r of read.rows) {
                if (++total > MAX_QUESTIONS) fail(`Upload up to ${MAX_QUESTIONS} questions at a time. Split the pack and upload the rest separately.`);
                const item = { source: source.label, line: r.line, text: (r.question || r.scenarioText || "").replace(/\s+/g, " ").slice(0, 90), status: "new", message: "" };
                items.push(item);
                // topic
                let topic = null;
                if (r.topic) {
                    topic = findTopic(r.topic);
                    if (!topic) { Object.assign(item, { status: "error", message: `Topic "${r.topic}" was not found in this chapter. Add it on the Topics tab or correct the number or name.` }); continue; }
                } else if (WRITTEN.has(kind)) {
                    if (known.length === 1) topic = known[0];
                    else { Object.assign(item, { status: "error", message: "Write the topic number or name. Short and long questions belong to a topic." }); continue; }
                }
                const row = bank.normalizeImportRow({
                    questionText: r.question, optionA: r.optionA, optionB: r.optionB, optionC: r.optionC, optionD: r.optionD,
                    correctOption: "", explanation: r.explanation, difficulty: key(r.difficulty) || undefined,
                    language: (key(r.language) || detectLanguage(r.question, r.scenarioText)).slice(0, 2),
                    isImportant: WRITTEN.has(kind) ? String(truthy(r.important)) : undefined,
                    scenarioTitle: r.scenarioTitle, scenarioText: r.scenarioText, cognitiveLevel: r.cognitiveLevel,
                }, kind, defaults);
                if (!WRITTEN.has(kind)) row.correctOption = letterOf(r.correct, r);
                const errors = bank.validateImportRow(row, { topic: topic ? String(topic.id || topic.number) : "" });
                if (errors.length) { Object.assign(item, { status: "error", message: errors.join(" ") }); continue; }
                const topicKey = topic ? (topic.id ? String(topic.id) : `new:${normNumber(topic.number)}`) : "-";
                const dedupe = `${pool(kind)}|${topicKey}|${bank.questionKey(r.question)}`;
                if (seen.has(dedupe)) { Object.assign(item, { status: "exists", message: "Already in the question bank for this topic (or listed twice in the file). Skipped." }); continue; }
                seen.add(dedupe);
                toSave.push({ kind, row, topic, item });
            }
        }
        section.total = items.length;
        section.add = items.filter((i) => i.status === "new").length;
        section.skipped = items.filter((i) => i.status === "exists").length;
        section.errors = items.filter((i) => i.status === "error").length;
        section.problems = problems(items);
        sections.push(section);
    }
    return { sections, toSave, notes };
}

async function run(files, context, { save = false, adminId, defaultLevel = "" } = {}) {
    const { errors, values } = await bank.getImportContextValues({ ...context, topic: "" });
    if (errors.length) fail(errors.join(" "));
    const chapter = await Chapter.findById(values.chapter).lean();
    if (!chapter) fail("The selected chapter no longer exists.", 404);
    const opened = await openFiles(files);

    // Topics tab(s)
    const topicRows = { items: [] };
    const rawTopics = [];
    for (const source of opened.found.topics) {
        try {
            const rows = curriculum.rowsFromMatrix(source.matrix, "topic", { allowEmpty: true }).filter((r) => !isExample(r.name));
            rows.forEach((r) => rawTopics.push({ ...r, source: source.label }));
        } catch (error) { topicRows.items.push({ source: source.label, line: 0, name: "", status: "error", message: error.message }); }
    }
    const evaluated = rawTopics.length ? await curriculum.evaluateTopics(rawTopics, chapter) : [];
    evaluated.forEach((r, i) => topicRows.items.push({ source: rawTopics[i].source, line: r.line, text: `${r.number ? `${r.number} · ` : ""}${r.name}`, name: r.name, number: r.number, description: r.description, videoUrl: r.videoUrl, status: r.status, message: r.message }));

    const existing = await Topic.find({ chapterId: chapter._id }).select("name topicNumber").lean();
    const asKnown = (list) => list.map((t) => ({ id: t._id, number: String(t.topicNumber), name: t.name }));
    const pending = topicRows.items.filter((i) => i.status === "new").map((i) => ({ id: null, number: String(i.number), name: i.name }));
    let result = await plan(opened, chapter, [...asKnown(existing), ...pending], { topicRows, defaults: { level: defaultLevel } });
    const summary = () => ({
        add: result.sections.reduce((n, s) => n + s.add, 0),
        skipped: result.sections.reduce((n, s) => n + s.skipped, 0),
        errors: result.sections.reduce((n, s) => n + s.errors, 0),
    });
    const common = { notes: opened.notes, chapter: { id: String(chapter._id), name: chapter.name } };
    if (!save) return { saved: false, sections: result.sections, summary: summary(), ...common };

    // Save: topics first, then every question with its topic's real id.
    const newTopics = topicRows.items.filter((i) => i.status === "new");
    let topicsAdded = 0;
    if (newTopics.length) {
        const docs = newTopics.map((t) => ({ name: t.name, topicNumber: t.number, description: t.description || "", videoUrl: t.videoUrl || "", chapterId: chapter._id, subjectId: chapter.subject, boardId: chapter.board, classId: chapter.class, groupId: chapter.group }));
        try { topicsAdded = (await Topic.insertMany(docs, { ordered: false })).length; } catch (error) { topicsAdded = error.insertedDocs?.length || 0; }
    }
    const fresh = await Topic.find({ chapterId: chapter._id }).select("name topicNumber").lean();
    result = await plan(opened, chapter, asKnown(fresh), { topicRows, defaults: { level: defaultLevel } });
    const added = Object.fromEntries(QUESTION_KINDS.map((k) => [k, 0]));
    const failed = [];
    const scenarioIds = new Map();
    const payloads = [];
    for (const entry of result.toSave) {
        const { kind, row, topic, item } = entry;
        try {
            const at = { ...values, topic: topic?.id || undefined };
            if (kind === "scenario_mcq") {
                const k = `${row.scenarioTitle}|${row.scenarioText}|${row.language}|${at.topic || ""}`;
                if (!scenarioIds.has(k)) scenarioIds.set(k, await bank.upsertScenario(row, adminId, at));
                row.scenario = scenarioIds.get(k);
            }
            const payload = await bank.buildQuestionFromImportRow(row, adminId, at);
            await new Question(payload).validate();
            payloads.push({ kind, payload, item });
        } catch (error) {
            failed.push({ ...item, status: "error", message: bank.getQuestionValidationMessage(error) });
        }
    }
    for (let start = 0; start < payloads.length; start += 200) {
        const chunk = payloads.slice(start, start + 200);
        let inserted = [];
        try { inserted = await Question.insertMany(chunk.map((c) => c.payload), { ordered: false }); } catch (error) { inserted = error.insertedDocs || []; }
        for (const doc of inserted) added[doc.contentType === "mcq" ? doc.type : doc.contentType]++;
        if (inserted.length < chunk.length) failed.push(...chunk.slice(inserted.length).map((c) => ({ ...c.item, status: "error", message: "This question could not be saved." })));
    }
    return { saved: true, sections: result.sections, summary: summary(), imported: { topics: topicsAdded, ...added, total: topicsAdded + Object.values(added).reduce((a, b) => a + b, 0) }, failed: failed.slice(0, 100), ...common };
}

// ---- the templates ----
// One look for every template: purple headings are REQUIRED columns, light headings are optional.
const HEAD_REQUIRED = { fontWeight: "bold", backgroundColor: "#5B21B6", color: "#FFFFFF" };
const HEAD_OPTIONAL = { fontWeight: "bold", backgroundColor: "#EDE9FE", color: "#3B0764" };
const HEAD_LEVEL = { fontWeight: "bold", backgroundColor: "#B45309", color: "#FFFFFF" };
const cell = (value, extra = {}) => (value === "" || value === undefined ? null : { value, type: typeof value === "number" ? Number : String, ...extra });
const EXAMPLE = { color: "#6B7280", fontStyle: "italic" };
const LEVEL_NOTE = "Knowledge, Understanding or Application";
// [heading, width, required, example for MCQ/scenario/short/long]
const COL = {
    topicNumber: ["Topic Number", 16, true, "1.1"], topicName: ["Topic Name", 46, true, "Example: Introduction to the chapter"], description: ["Description", 50, false, "A short summary (optional)"], youtube: ["YouTube Link", 46, false, "https://www.youtube.com/watch?v=xxxxxxxxxxx (optional)"],
    topic: ["Topic", 14, true, "1.1"], scenario: ["Scenario", 60, true, "A student pushes a trolley… (write the passage once, on the first row)"],
    question: ["Question", 62, true, null], optionA: ["Option A", 26, true, null], optionB: ["Option B", 26, true, null], optionC: ["Option C", 26, false, null], optionD: ["Option D", 26, false, null],
    correct: ["Correct Answer", 15, true, "A"], level: ["Cognitive Level", 20, true, null], explanation: ["Explanation", 44, false, null], difficulty: ["Difficulty", 12, false, "easy"], important: ["Important", 11, false, "yes"],
};
const SAMPLES = {
    standard_mcq: { question: "Example: Which unit measures force?", optionA: "Newton", optionB: "Joule", optionC: "Watt", optionD: "Pascal", level: "Knowledge", explanation: "The newton is the SI unit of force." },
    scenario_mcq: { question: "Example: What happens when the push is doubled?", optionA: "It accelerates more", optionB: "It stops", optionC: "Nothing", optionD: "It floats", level: "Understanding", explanation: "", difficulty: "medium" },
    short_question: { question: "Example: Define force.", level: "Knowledge" },
    long_question: { question: "Example: Design an experiment to verify Newton's second law and calculate the acceleration.", level: "Application", important: "no" },
};
const ORDER = {
    standard_mcq: ["topic", "question", "optionA", "optionB", "optionC", "optionD", "correct", "level", "explanation", "difficulty"],
    scenario_mcq: ["topic", "scenario", "question", "optionA", "optionB", "optionC", "optionD", "correct", "level", "explanation", "difficulty"],
    short_question: ["topic", "question", "level", "important"],
    long_question: ["topic", "question", "level", "important"],
};
// withTopic: false for the "one file per topic" files, where the topic is the number in the file name.
function sheetData(kind, { withTopic = true, topicNumber = "", topics = [] } = {}) {
    if (kind === "topics") {
        const keys = ["topicNumber", "topicName", "description", "youtube"];
        const body = topics.length ? topics.map((t) => [cell(String(t.topicNumber || ""), {}), cell(t.name || "", {}), cell(t.description || "", {}), null]) : [keys.map((k) => cell(COL[k][3], EXAMPLE))];
        return { data: [keys.map((k) => ({ value: COL[k][0], type: String, ...(COL[k][2] ? HEAD_REQUIRED : HEAD_OPTIONAL) })), ...body], columns: keys.map((k) => ({ width: COL[k][1] })), stickyRowsCount: 1 };
    }
    const keys = ORDER[kind].filter((k) => withTopic || k !== "topic");
    const example = (k) => (SAMPLES[kind][k] !== undefined ? SAMPLES[kind][k] : k === "topic" ? topicNumber || COL.topic[3] : COL[k][3] || "");
    return {
        data: [keys.map((k) => ({ value: COL[k][0], type: String, ...(k === "level" ? HEAD_LEVEL : COL[k][2] ? HEAD_REQUIRED : HEAD_OPTIONAL) })), keys.map((k) => cell(example(k), EXAMPLE))],
        columns: keys.map((k) => ({ width: COL[k][1] })), stickyRowsCount: 1,
    };
}
const LEVELS_GUIDE = [
    "COGNITIVE LEVEL: required for every question (students never see it)",
    "   Knowledge       recall: define, state, list, name, identify, what is…",
    "   Understanding   explain, describe, compare, differentiate, why / how…",
    "   Application     solve, calculate, design, justify, use in a new situation…",
    `   Type one of: ${LEVEL_NOTE}. A row with an empty or misspelt level is not saved until you fix it,`,
    "   unless you choose a default level on the upload screen (it fills only the empty cells).",
];
const COLOUR_GUIDE = ["HEADING COLOURS", "   Dark purple = required column.   Light purple = optional column.   Orange = Cognitive Level (required)."];
const COMMON_GUIDE = [
    "MCQs: Correct Answer is A, B, C or D. Option C and D can stay empty for a 2-option question. Difficulty is easy, medium or hard (optional).",
    "Scenario MCQs: write the Scenario passage on its first row only; rows below with an empty Scenario cell use the same passage.",
    "Short and long questions: Important can be yes or no (optional).",
    "Urdu questions are detected automatically.",
    "The grey rows that start with 'Example:' are ignored. Delete or overwrite them.",
    "Uploading the same file again is safe: questions and topics that already exist are skipped. You see a preview first; nothing is saved until you confirm.",
];
const GUIDES = {
    workbook: ["CHAPTER PACK: the topics and every question of one chapter in ONE Excel file", "",
        "WHAT IS IN THIS FILE (one tab for each)",
        "   Topics           the topic number and name of every topic of the chapter",
        "   MCQs             standard multiple choice questions",
        "   Scenario MCQs    MCQs that share a reading passage (scenario)",
        "   Short Questions  short written questions",
        "   Long Questions   long written questions", "",
        "HOW TO USE: 3 EASY STEPS",
        "   STEP 1  Open the Topics tab. If your chapter's topics are already listed, leave them. Otherwise add one row per topic (Topic Number like 7.1, and Topic Name).",
        "   STEP 2  Open each question tab you need and add your questions, one per row. In the Topic column write the topic number (for example 7.1.1).",
        "           You can write the topic once: empty Topic cells use the topic above. Do not fill a tab you have no questions for: it is skipped.",
        "   STEP 3  Save the file and upload it in Question Bank > Bulk upload > Chapter pack. You see a preview first and nothing is saved until you confirm.", "",
        ...COLOUR_GUIDE, "", ...LEVELS_GUIDE, "", "COLUMN HELP", ...COMMON_GUIDE.map((l) => `   ${l}`),
        "   Tip: if Excel turns the topic number 1.10 into 1.1, write the topic's name in the Topic column instead, or format the column as Text."],
    zip: ["CHAPTER PACK AS SEPARATE FILES (one file for each kind of question)", "",
        "HOW TO USE", "   1. Fill only the files you need: 1 Topics, 2 MCQs, 3 Scenario MCQs, 4 Short Questions, 5 Long Questions. Delete the rest.",
        "   2. In each question file write the topic in the Topic column (number like 1.1, or name). Empty cells use the topic above.",
        "   3. Upload the ZIP (or the Excel files together) in Question Bank > Bulk upload > Chapter pack.", "", ...COLOUR_GUIDE, "", ...LEVELS_GUIDE, "", "NOTES", ...COMMON_GUIDE.map((l) => `   ${l}`)],
    topicfiles: ["ONE FILE PER TOPIC: separate MCQ / scenario / short / long files for every topic", "",
        "HOW TO USE", "   1. The topic is the NUMBER AT THE START OF THE FILE NAME (for example '7.1.1 MCQs.xlsx'). Do not rename the number.",
        "   2. There is no Topic column: everything in a file goes to the topic in its name.",
        "   3. Delete the files you do not need. Fill the rest and upload them together in Question Bank > Bulk upload > Many files.", "", ...COLOUR_GUIDE, "", ...LEVELS_GUIDE, "", "NOTES", ...COMMON_GUIDE.map((l) => `   ${l}`)],
    single: ["ONE FILE: one type of question for one topic", "",
        "HOW TO USE", "   1. Choose the topic and the question type on the upload screen first. Everything in this file goes to that topic.",
        "   2. Fill the rows below the headings and upload the file. There is no Topic column.", "", ...COLOUR_GUIDE, "", ...LEVELS_GUIDE, "", "NOTES", ...COMMON_GUIDE.map((l) => `   ${l}`)],
};
const guideSheet = (which) => ({
    data: GUIDES[which].map((line, i) => [{ value: line, type: String, ...(i === 0 ? { fontWeight: "bold", fontSize: 14, color: "#3B0764" } : /^[A-Z][A-Z :()/,'\-–a-z]*$/.test(line) && line === line.toUpperCase() && line.trim() ? { fontWeight: "bold", color: "#5B21B6" } : /^COGNITIVE LEVEL/.test(line) ? { fontWeight: "bold", color: "#B45309" } : {}) }]),
    sheet: "Instructions", columns: [{ width: 140 }],
});
const xlsx = (sheets) => writeXlsxFile(sheets).toBuffer();
const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const safeName = (value) => String(value).replace(/[\\/:*?"<>|]+/g, "-").trim();

// format: "workbook" (chapter pack, one file) | "zip" (chapter pack, a file per kind) | "topicfiles" (a file per topic and kind,
// pre-filled with the chapter's topics) | "single" (one question type: pass kind).
async function template(format, { topics = [], kind = "standard_mcq" } = {}) {
    if (format === "zip") {
        const zip = new JSZip();
        for (const { kind: k, tab, file } of KINDS) zip.file(file, await xlsx([guideSheet("zip"), { ...sheetData(k, { topics, topicNumber: topics[0]?.topicNumber }), sheet: tab }]));
        zip.file("READ ME.txt", GUIDES.zip.join("\r\n"));
        return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), name: "chapter-pack-files.zip", type: "application/zip" };
    }
    if (format === "topicfiles") {
        const zip = new JSZip();
        const list = topics.length ? topics : [{ topicNumber: "1.1", name: "Example topic" }];
        for (const topic of list) {
            const number = safeName(topic.topicNumber || "1.1");
            for (const [k, label] of [["standard_mcq", "MCQs"], ["scenario_mcq", "Scenario MCQs"], ["short_question", "Short Questions"], ["long_question", "Long Questions"]]) {
                zip.file(`${number} ${label}.xlsx`, await xlsx([{ ...sheetData(k, { withTopic: false }), sheet: `${number} ${label}`.slice(0, 31) }, guideSheet("topicfiles")]));
            }
        }
        return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), name: "topic-files.zip", type: "application/zip" };
    }
    if (format === "single") {
        const spec = KINDS.find((k) => k.kind === kind) || KINDS[1];
        return { buffer: await xlsx([{ ...sheetData(spec.kind, { withTopic: false }), sheet: spec.tab }, guideSheet("single")]), name: `${spec.kind}-import-template.xlsx`, type: MIME };
    }
    return { buffer: await xlsx([guideSheet("workbook"), ...KINDS.map(({ kind: k, tab }) => ({ ...sheetData(k, { topics, topicNumber: topics[0]?.topicNumber }), sheet: tab }))]), name: "chapter-pack.xlsx", type: MIME };
}

module.exports = { run, template, kindFromName, kindFromHeaders, readQuestionRows, findHeader, letterOf, KINDS };
