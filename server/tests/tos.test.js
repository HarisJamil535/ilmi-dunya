const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const JSZip = require("jszip");
const engine = require("../src/services/paperEngine");
const { buildTos, renderTosDocx, renderTosPdf, topicRange, sectionLetter } = require("../src/services/tosDocument");

const oid = () => String(new mongoose.Types.ObjectId());
const LV = ["knowledge", "understanding", "application"];
const ids = { board: oid(), class: oid(), subject: oid() };
const chapters = [1, 2, 3].map(n => ({ _id: oid(), name: ["Measurements", "Kinematics", "Dynamics"][n - 1], chapterNumber: n }));
const topics = chapters.flatMap(ch => [1, 2, 3, 4].map(t => ({ _id: oid(), topicNumber: `${ch.chapterNumber}.${t}`, chapterId: ch._id })));

// A bank like a real chapter set: every chapter has MCQs, short and long questions at all three levels.
function bank() {
    const list = [];
    let n = 0;
    for (const ch of chapters) {
        const chTopics = topics.filter(t => t.chapterId === ch._id);
        for (const level of LV) {
            for (let i = 0; i < 8; i++) list.push({ _id: oid(), contentType: "mcq", questionText: `MCQ ${++n} (${level})`, options: [{ key: "A", text: "a" }, { key: "B", text: "b" }, { key: "C", text: "c" }], correctOption: "B", chapter: ch._id, topic: chTopics[i % 4]._id, cognitiveLevel: level, isImportant: false });
            for (let i = 0; i < 5; i++) list.push({ _id: oid(), contentType: "short_question", questionText: `Short ${++n} (${level})`, chapter: ch._id, topic: chTopics[i % 4]._id, cognitiveLevel: level });
            for (let i = 0; i < 3; i++) list.push({ _id: oid(), contentType: "long_question", questionText: `Long ${++n} (${level})`, chapter: ch._id, topic: chTopics[i % 4]._id, cognitiveLevel: level });
        }
    }
    return list;
}
const PATTERN = [
    { kind: "mcq", name: "Section A", heading: "Multiple Choice Questions", total: 12, marksEach: 1 },
    { kind: "short", name: "Section B", heading: "Short Questions", total: 6, attempt: 4, marksEach: 2, choice: true },
    { kind: "long", name: "Section C", heading: "Long Questions", total: 3, attempt: 2, marksEach: 5, choice: true },
];
const configOf = (mix, versions = ["A", "B"]) => engine.normalizeConfig({
    header: { examName: "Mid Term 2026", subjectTitle: "Physics", className: "9th", schoolName: "Model School" },
    scope: { ...ids, chapters: chapters.map(ch => ({ chapter: ch._id })) }, sections: PATTERN, versions, options: { cognitiveMix: mix },
});
const qMap = (list, extra = []) => new Map([...list, ...extra].map(q => [String(q._id), { cognitiveLevel: q.cognitiveLevel, chapter: q.chapter, topic: q.topic }]));
const count = (data) => data.rows.reduce((sum, row) => sum + row.cells.flat().join(",").split(",").filter(part => /\d|[ivx]/.test(part)).length, 0);

test("a teacher's journey: a different mix per section, picked, printed in two versions, and its ToS", async () => {
    const pool = bank();
    const mix = { mode: "percent", scope: "sections", includeUntagged: false, perSection: {
        S1: { knowledge: 30, understanding: 40, application: 30 },
        S2: { knowledge: 20, understanding: 50, application: 30 },
        S3: { knowledge: 0, understanding: 40, application: 60 },
    } };
    const config = configOf(mix);
    assert.equal(config.options.cognitiveMix.scope, "sections");
    const { selection, warnings } = engine.generateSelection(config, pool, { seed: "journey" });
    assert.deepEqual(warnings, [], "the bank is big enough: no warnings");
    const level = new Map(pool.map(q => [q._id, q.cognitiveLevel]));
    const tally = sectionId => selection[sectionId].flatMap(slot => slot.questions).reduce((acc, qid) => ({ ...acc, [level.get(qid)]: (acc[level.get(qid)] || 0) + 1 }), {});
    assert.deepEqual(tally("S1"), { knowledge: 4, understanding: 5, application: 3 }, "MCQs 30/40/30 of 12 (rounded, adding up to 12)");
    const s2 = tally("S2");
    assert.equal(s2.knowledge + s2.understanding + s2.application, 12, "6 OR pairs = 12 short questions");
    assert.deepEqual(s2, { knowledge: 2, understanding: 6, application: 4 }, "short questions 20/50/30 of 6 slots, two questions each");
    assert.deepEqual(tally("S3"), { understanding: 2, application: 4 }, "long questions: no Knowledge at all");

    const custom = [{ _id: "c_own1", contentType: "short_question", questionText: "My own question", chapter: "", isCustom: true, cognitiveLevel: "application", options: [], isImportant: false, topic: "", scenario: "" }];
    selection.S2 = [...selection.S2.slice(0, 5), { scenario: "", questions: [selection.S2[5].questions[0], "c_own1"] }];
    const questions = [...pool, ...custom];
    const versions = config.versions.map(letter => engine.buildPaper(config, selection, questions, letter, { seed: "journey" }));
    const [tosA, tosB] = versions.map(paper => buildTos({ paper, config, questions: qMap(pool, custom), chapters, topics, title: "Physics test" }));

    // Every printed question is in the table once; the marks add up to the paper.
    const printed = versions[0].sections.reduce((sum, section) => sum + section.items.reduce((n, item) => n + (item.type === "mcq" ? 1 : item.alternatives.length), 0), 0);
    assert.equal(count(tosA), printed, "each printed question appears exactly once");
    assert.equal(tosA.totals.all, "30", "12 + 4×2 + 2×5 = 30 marks");
    assert.equal(tosA.totals.paperMarks, "30");
    const rowMarks = tosA.rows.reduce((sum, row) => sum + row.rawMarks, 0);
    assert.ok(Math.abs(rowMarks - 30) < 1e-9);
    const percents = tosA.rows.reduce((sum, row) => sum + Number(row.percent.replace("%", "")), 0);
    assert.ok(Math.abs(percents - 100) <= 0.3, `row percentages add up to 100 (${percents})`);
    assert.deepEqual(tosA.rows.map(row => row.short), ["K", "U", "A"]);
    assert.equal(tosA.hasUntagged, false);

    // The same marks per level in every version; only the question numbers move.
    assert.deepEqual(tosA.rows.map(row => row.marks), tosB.rows.map(row => row.marks));
    assert.match(tosA.subtitle, /Version A/);
    assert.match(tosB.subtitle, /Version B/);

    // Cells use the printed numbers and (f)/(s) for the two choices of an OR question.
    const allCells = tosA.rows.flatMap(row => row.cells.flat()).join(" | ");
    assert.match(allCells, /A: \d+/);
    assert.match(allCells, /B: [ivx]+ \(f\)/);
    assert.match(allCells, /B: [ivx]+ \(s\)|B: [ivx]+ \(f\), [ivx]+ \(s\)/);
    assert.match(allCells, /C: \d \([fs]\)/);
    // The number in the table is the number on the paper.
    const firstMcq = versions[0].sections[0].items[0];
    const levelOfFirst = level.get(firstMcq.id);
    const chapterIndex = chapters.findIndex(ch => ch._id === pool.find(q => q._id === firstMcq.id).chapter);
    const row = tosA.rows.find(r => r.level === levelOfFirst);
    assert.ok(row.cells[chapterIndex].some(line => new RegExp(`^A: (.*, )?${firstMcq.no}(,|$)`).test(line)), "question 1 is listed under its own level and chapter");

    // The teacher's own question gets its own column, at its level.
    assert.equal(tosA.columns.at(-1).heading, "Own");
    assert.ok(tosA.rows.find(r => r.level === "application").cells.at(-1).length, "own application question listed");

    // Chapters and the topics the questions come from.
    assert.deepEqual(tosA.columns.slice(0, 3).map(c => c.heading), ["Chapter 1", "Chapter 2", "Chapter 3"]);
    assert.ok(tosA.columns.slice(0, 3).every(c => /^\d\.\d/.test(c.topics)), "topic ranges are shown");
});

test("untagged questions get their own row, and an empty cell shows nothing", () => {
    const pool = bank();
    pool.filter(q => q.contentType === "mcq").slice(0, 30).forEach(q => { delete q.cognitiveLevel; });
    const config = configOf({ mode: "none" }, ["A"]);
    const { selection } = engine.generateSelection(config, pool, { seed: "x" });
    const paper = engine.buildPaper(config, selection, pool, "A", { seed: "x" });
    const data = buildTos({ paper, config, questions: qMap(pool), chapters, topics });
    if (data.hasUntagged) assert.equal(data.rows.at(-1).label, "Not tagged");
    assert.equal(count(data), paper.sections.reduce((s, sec) => s + sec.items.reduce((n, item) => n + (item.type === "mcq" ? 1 : item.alternatives.length), 0), 0));
    assert.doesNotMatch(data.subtitle, /Version/, "a single version does not say 'Version A'");
});

test("small helpers: topic ranges and section letters", () => {
    assert.equal(topicRange(["1.1", "1.2", "1.3", "1.5", "1.10", "1.11"]), "1.1–1.3, 1.5, 1.10–1.11");
    assert.equal(topicRange(["2.1"]), "2.1");
    assert.equal(topicRange([]), "");
    assert.equal(sectionLetter({ name: "Section B" }, 0), "B");
    assert.equal(sectionLetter({ name: "Objective part" }, 2), "C");
});

test("the Word and PDF files carry the whole table in the FBISE layout", async () => {
    const pool = bank();
    const config = configOf({ mode: "percent", knowledge: 30, understanding: 40, application: 30 }, ["A"]);
    const { selection } = engine.generateSelection(config, pool, { seed: "files" });
    const paper = engine.buildPaper(config, selection, pool, "A", { seed: "files" });
    const data = buildTos({ paper, config, questions: qMap(pool), chapters, topics });

    const docx = await renderTosDocx(data);
    const xml = await (await JSZip.loadAsync(docx)).file("word/document.xml").async("string");
    const text = xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const expected of ["Table of Specifications (ToS) Mid Term 2026 Physics Class 9th", "Content / Chapters", "Assessment Objectives", "Knowledge", "Understanding", "Application", "Total Marks", "Total Percentages", "Percentage", "100%", "Chapter 1", "Measurements", data.totals.all]) {
        assert.ok(text.includes(expected), `Word has "${expected}"`);
    }
    assert.match(xml, /w:orient="landscape"/, "landscape page");
    assert.match(xml, /btLr/, "topic headings run sideways like the FBISE form");
    for (const line of data.rows[0].cells.flat()) assert.ok(text.includes(line), `Word lists ${line}`);

    const pdf = await renderTosPdf(data);
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tos-"));
    fs.writeFileSync(path.join(dir, "tos.pdf"), pdf);
    let pdfText = "";
    try { pdfText = execFileSync("pdftotext", ["-layout", path.join(dir, "tos.pdf"), "-"]).toString(); } catch { /* pdftotext not installed */ }
    if (pdfText) {
        for (const expected of ["Table of Specifications", "Knowledge", "Understanding", "Application", "Total Marks", "Percentages", "100%"]) assert.ok(pdfText.includes(expected), `PDF has "${expected}"`);
        assert.equal((pdfText.match(/\f/g) || []).length <= 1, true, "fits on one page");
    }
});

test("very many chapters still fit, with a smaller font", async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ _id: oid(), name: `Chapter name number ${i + 1}`, chapterNumber: i + 1 }));
    const pool = many.flatMap(ch => LV.flatMap(level => [1, 2].map(k => ({ _id: oid(), contentType: "mcq", questionText: `${ch.name} ${level} ${k}`, options: [{ key: "A", text: "a" }, { key: "B", text: "b" }], correctOption: "A", chapter: ch._id, cognitiveLevel: level }))));
    const config = engine.normalizeConfig({ header: {}, scope: { ...ids, chapters: many.map(ch => ({ chapter: ch._id })) }, sections: [{ kind: "mcq", name: "Section A", total: 40, marksEach: 1 }], options: {} });
    const { selection } = engine.generateSelection(config, pool, { seed: "m" });
    const paper = engine.buildPaper(config, selection, pool, "A", { seed: "m" });
    const data = buildTos({ paper, config, questions: qMap(pool), chapters: many, topics: [] });
    assert.equal(data.columns.length, 14);
    const pdf = await renderTosPdf(data);
    assert.ok(pdf.length > 1000);
    assert.ok((await renderTosDocx(data)).length > 1000);
});

test("each-section mix: every section needs its own, and the paper-wide numbers are then not required", () => {
    const base = { header: {}, scope: { ...ids, chapters: chapters.map(ch => ({ chapter: ch._id })) }, sections: PATTERN };
    assert.throws(() => engine.normalizeConfig({ ...base, options: { cognitiveMix: { mode: "percent", scope: "sections", perSection: { S1: { knowledge: 50, understanding: 50, application: 0 } } } } }), /Section B: set its cognitive level mix/);
    const ok = engine.normalizeConfig({ ...base, options: { cognitiveMix: { mode: "percent", scope: "sections", knowledge: 1, understanding: 1, application: 1, perSection: { S1: { knowledge: 50, understanding: 50, application: 0 }, S2: { knowledge: 0, understanding: 0, application: 100 }, S3: { knowledge: 34, understanding: 33, application: 33 } } } } });
    assert.equal(ok.options.cognitiveMix.scope, "sections");
    assert.deepEqual(engine.mixFor(ok, ok.sections[1]), { knowledge: 0, understanding: 0, application: 100 });
    assert.throws(() => engine.normalizeConfig({ ...base, options: { cognitiveMix: { mode: "percent", scope: "paper", knowledge: 1, understanding: 1, application: 1 } } }), /must add up to 100%/, "whole-paper scope still checks the paper numbers");
});

test("GET /papers/:id/tos: the preview, the Word file and the PDF of a saved paper", async () => {
    const QuestionPaper = require("../src/models/QuestionPaper");
    const Question = require("../src/models/Question");
    const Chapter = require("../src/models/Chapter");
    const Topic = require("../src/models/Topic");
    const QuestionScenario = require("../src/models/QuestionScenario");
    const papers = require("../src/controllers/paperController");
    const pool = bank();
    const config = configOf({ mode: "percent", knowledge: 30, understanding: 40, application: 30 }, ["A", "B"]);
    const { selection } = engine.generateSelection(config, pool, { seed: "api" });
    const owner = oid();
    const saved = { _id: oid(), owner, title: "Physics mid term", config, selection, seed: "api", custom: [] };
    const chain = (get) => { const c = { select: (s) => { c.sel = s; return c; }, sort: () => c, lean: async () => get(c) }; return c; };
    const keep = [[QuestionPaper, "findById"], [QuestionPaper, "updateOne"], [Question, "find"], [Chapter, "find"], [Topic, "find"], [QuestionScenario, "find"]].map(([m, k]) => [m, k, m[k]]);
    const selects = [];
    QuestionPaper.findById = () => chain(() => saved);
    QuestionPaper.updateOne = async () => ({});
    Question.find = (filter) => chain((c) => { selects.push(c.sel); const wanted = new Set((filter._id?.$in || []).map(String)); return pool.filter(q => wanted.has(q._id)).map(q => (String(c.sel).includes("+cognitiveLevel") ? q : (({ cognitiveLevel, ...rest }) => rest)(q))); });
    Chapter.find = () => chain(() => chapters);
    Topic.find = () => chain(() => topics);
    QuestionScenario.find = () => chain(() => []);
    const call = (query) => new Promise((resolve, reject) => {
        const res = { headers: {}, set(h) { Object.assign(res.headers, h); return res; }, status(c) { res.code = c; return res; }, json(b) { resolve({ json: b, res }); }, send(b) { resolve({ body: b, res }); } };
        papers.tableOfSpecifications({ params: { id: saved._id }, query, admin: { _id: owner, role: "admin" } }, res, reject);
    });
    try {
        const preview = await call({ format: "json", version: "B" });
        assert.equal(preview.json.version, "B");
        assert.deepEqual(preview.json.versions, ["A", "B"]);
        assert.deepEqual(preview.json.tos.rows.map(r => r.short), ["K", "U", "A"]);
        assert.equal(preview.json.tos.totals.all, "30");
        assert.ok(selects.some(s => String(s).includes("+cognitiveLevel")), "the ToS asks for the level (admin only)");
        assert.ok(selects.some(s => !String(s).includes("cognitive")), "the printed paper itself is still built without it");
        const word = await call({ format: "docx" });
        assert.match(word.res.headers["Content-Disposition"], /Physics_Mid-Term-2026_Table-of-Specifications_Version-A\.docx/);
        assert.equal(word.body.subarray(0, 2).toString(), "PK");
        const pdf = await call({ format: "pdf", version: "B" });
        assert.match(pdf.res.headers["Content-Disposition"], /Version-B\.pdf/);
        assert.equal(pdf.body.subarray(0, 4).toString(), "%PDF");
    } finally { keep.forEach(([m, k, v]) => { m[k] = v; }); }
});

test("the ToS adds up to the paper even when the teacher added an extra written question", () => {
    const pool = bank();
    const config = configOf({ mode: "none" }, ["A"]);
    const { selection } = engine.generateSelection(config, pool, { seed: "extra" });
    const own = { _id: "c_extra1", contentType: "short_question", questionText: "Extra", chapter: "", isCustom: true, cognitiveLevel: "knowledge", options: [], isImportant: false, topic: "", scenario: "" };
    selection.S2 = [...selection.S2, { scenario: "", questions: [own._id] }];
    const paper = engine.buildPaper(config, selection, [...pool, own], "A", { seed: "extra" });
    const data = buildTos({ paper, config, questions: qMap(pool, [own]), chapters, topics });
    assert.equal(data.totals.all, "30", "4 of the 7 printed short questions x 2 marks still = 8 marks");
    assert.equal(data.totals.all, data.totals.paperMarks);
});

test("edge cases: scenario MCQs with mixed levels, the torn two-group layout, an old paper with no mix", () => {
    const pool = bank();
    const scenario = oid();
    const trio = ["knowledge", "application", "application"].map((level, i) => ({ _id: oid(), contentType: "mcq", questionText: `Scenario q${i}`, options: [{ key: "A", text: "a" }, { key: "B", text: "b" }], correctOption: "A", chapter: chapters[0]._id, topic: topics[0]._id, scenario, cognitiveLevel: level }));
    const all = [...pool, ...trio];
    const config = engine.normalizeConfig({ header: { subjectTitle: "Physics" }, scope: { ...ids, chapters: chapters.map(ch => ({ chapter: ch._id })) }, sections: [{ kind: "mcq", name: "Section A", total: 6, marksEach: 1 }], layout: { mode: "tear" } });
    assert.deepEqual(config.versions, ["A", "B"], "a torn sheet has two groups");
    assert.equal(config.options.cognitiveMix.mode, "none", "an old paper (no setting) means no mix");
    const selection = { S1: [{ scenario, questions: trio.map(q => q._id) }, ...pool.filter(q => q.contentType === "mcq").slice(0, 3).map(q => ({ scenario: "", questions: [q._id] }))] };
    for (const letter of config.versions) {
        const paper = engine.buildPaper(config, selection, all, letter, { seed: "edge", scenarios: { [scenario]: { title: "S", scenarioText: "text" } } });
        const data = buildTos({ paper, config, questions: qMap(all), chapters, topics });
        assert.equal(count(data), 6);
        const scenarioNumbers = paper.sections[0].items.filter(item => item.type === "mcq" && trio.some(q => q._id === item.id));
        for (const item of scenarioNumbers) {
            const lvl = trio.find(q => q._id === item.id).cognitiveLevel;
            assert.ok(data.rows.find(r => r.level === lvl).cells[0].some(line => new RegExp(`(: |, )${item.no}(,|$)`).test(line)), `scenario question ${item.no} is listed at its own level (${lvl})`);
        }
    }
});

test("GET /papers/:id/tos refuses a PBA paper and a paper with no questions, with clear messages", async () => {
    const QuestionPaper = require("../src/models/QuestionPaper");
    const QuestionScenario = require("../src/models/QuestionScenario");
    const Question = require("../src/models/Question");
    const papers = require("../src/controllers/paperController");
    const owner = oid();
    const keep = [[QuestionPaper, "findById", QuestionPaper.findById], [Question, "find", Question.find], [QuestionScenario, "find", QuestionScenario.find]];
    const chain = (v) => { const c = { select: () => c, sort: () => c, lean: async () => v }; return c; };
    const ask = (doc) => new Promise((resolve) => { QuestionPaper.findById = () => chain(doc); papers.tableOfSpecifications({ params: { id: String(doc._id) }, query: { format: "json" }, admin: { _id: owner } }, { json: resolve, set() { return this; }, send: resolve, status() { return this; } }, resolve); });
    Question.find = () => chain([]); QuestionScenario.find = () => chain([]);
    try {
        const pba = await ask({ _id: oid(), owner, config: { kind: "pba" } });
        assert.match(pba.message, /question papers only/);
        const empty = await ask({ _id: oid(), owner, seed: "e", selection: {}, custom: [], config: { header: {}, scope: { ...ids, chapters: [{ chapter: chapters[0]._id }] }, sections: [{ kind: "mcq", name: "Section A", total: 5, marksEach: 1 }] } });
        assert.match(empty.message, /no questions yet/);
        const notMine = await new Promise((resolve) => { QuestionPaper.findById = () => chain({ _id: oid(), owner: oid(), config: {} }); papers.tableOfSpecifications({ params: { id: oid() }, query: {}, admin: { _id: owner, role: "admin" } }, { json: resolve }, resolve); });
        assert.equal(notMine.status, 404, "another teacher's paper is not found");
    } finally { keep.forEach(([m, k, v]) => { m[k] = v; }); }
});
