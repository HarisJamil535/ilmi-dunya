const test = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const JSZip = require("jszip");
const writeXlsxFile = require("write-excel-file/node");

const Chapter = require("../src/models/Chapter");
const Topic = require("../src/models/Topic");
const Question = require("../src/models/Question");
const QuestionScenario = require("../src/models/QuestionScenario");
const Board = require("../src/models/Board");
const ClassModel = require("../src/models/Class");
const Group = require("../src/models/Group");
const Subject = require("../src/models/Subject");
const master = require("../src/services/masterImport");

const id = () => new mongoose.Types.ObjectId();
const ctx = { board: id(), class: id(), group: id(), subject: id(), chapter: id() };
const chapter = { _id: ctx.chapter, name: "Forces", chapterNumber: 1, board: ctx.board, class: ctx.class, group: ctx.group, subject: ctx.subject };
const chain = (get) => { const c = { select: () => c, sort: () => c, lean: async () => get(), then: (a, b) => Promise.resolve(get()).then(a, b) }; return c; };

// A tiny stand-in for the database: only the calls the chapter pack makes.
function fakeDb({ topics = [], questions = [] } = {}) {
    const db = { topics: [...topics], questions: [...questions], scenarios: [] };
    const saved = [];
    const patch = (model, name, value) => { saved.push([model, name, model[name]]); model[name] = value; };
    patch(Board, "findById", () => chain(() => ({ _id: ctx.board })));
    patch(ClassModel, "findById", () => chain(() => ({ _id: ctx.class })));
    patch(Group, "findById", () => chain(() => ({ _id: ctx.group })));
    patch(Subject, "findOne", () => chain(() => ({ _id: ctx.subject })));
    patch(Chapter, "findOne", () => chain(() => ({ _id: ctx.chapter })));
    patch(Chapter, "findById", () => chain(() => chapter));
    patch(Topic, "find", () => chain(() => db.topics));
    patch(Topic, "findOne", () => chain(() => null));
    patch(Topic, "insertMany", async (docs) => { const made = docs.map((d) => ({ ...d, _id: id() })); db.topics.push(...made); return made; });
    patch(Question, "find", () => chain(() => db.questions));
    patch(Question, "insertMany", async (docs) => { const made = docs.map((d) => ({ ...d, _id: id() })); db.questions.push(...made); return made; });
    patch(QuestionScenario, "findOneAndUpdate", async (filter, doc) => { const made = { _id: id(), ...doc }; db.scenarios.push(made); return made; });
    db.restore = () => saved.reverse().forEach(([model, name, original]) => { model[name] = original; });
    return db;
}

const head = (labels) => labels.map((value) => ({ value, type: String }));
const row = (values) => values.map((value) => (value === "" ? null : { value: String(value), type: String }));
async function workbook(sheets) { return writeXlsxFile(sheets.map(([sheet, rows]) => ({ sheet, data: rows.map((r, i) => (i === 0 ? head(r) : row(r))) }))).toBuffer(); }
const file = (buffer, originalname) => ({ buffer, originalname });
const section = (result, kind) => result.sections.find((s) => s.kind === kind);

const TOPICS = [["Topic Number", "Topic Name", "Description", "YouTube Link"], ["1.2", "Forces", "About forces", ""], ["1.3", "Motion", "", "www.youtube.com/watch?v=abc"], ["1.1", "Existing topic", "", ""], ["9.9", "Example: delete me", "", ""]];
const MCQS = [["Topic", "Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Explanation", "Cognitive Level"],
    ["1.2", "What is the unit of force?", "Joule", "Newton", "Watt", "Pascal", "B", "SI unit", "Knowledge"],
    ["", "Force is a ... quantity", "scalar", "vector", "", "", "option b", "", "understanding"],
    ["Motion", "Speed is distance over ...", "time", "mass", "", "", "A", "", "APPLICATION"],
    ["4.4", "Unknown topic question", "a", "b", "", "", "A", "", "Knowledge"],
    ["1.2", "What is the unit of force?", "Joule", "Newton", "Watt", "Pascal", "B", "", "understanding"],
    ["1.3", "Broken answer", "a", "b", "", "", "D", "", "APPLICATION"],
    ["1.3", "قوت کی اکائی کیا ہے؟", "نیوٹن", "جول", "", "", "1", "", "Knowledge"]];
const SCENARIO = [["Topic", "Scenario", "Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Cognitive Level"],
    ["1.3", "A student pushes a trolley along a smooth floor.", "What speeds it up?", "A push", "Nothing", "", "", "A", "Knowledge"],
    ["", "", "What slows it down?", "Friction", "Nothing", "", "", "A", "understanding"]];
const SHORT = [["Topic", "Question", "Cognitive Level", "Important"], ["", "Define force.", "Knowledge", "yes"], ["Forces", "State Newton's first law.", "Knowledge", ""], ["1.2", "Define force.", "Knowledge", "yes"]];

test("chapter pack: one workbook adds topics, then MCQs, scenario MCQs and short questions; missing tabs are skipped", async () => {
    const db = fakeDb({ topics: [{ _id: id(), name: "Existing topic", topicNumber: "1.1" }] });
    try {
        const buffer = await workbook([["Instructions", [["Read me"]]], ["Topics", TOPICS], ["MCQs", MCQS], ["Scenario MCQs", SCENARIO], ["Short Questions", SHORT]]);
        const preview = await master.run([file(buffer, "pack.xlsx")], ctx);
        assert.equal(preview.saved, false);
        assert.equal(db.topics.length, 1, "a preview saves nothing");
        assert.equal(db.questions.length, 0);

        const topics = section(preview, "topics");
        assert.deepEqual([topics.add, topics.skipped, topics.errors], [2, 1, 0], "1.2 and 1.3 are new, 1.1 exists, the Example row is ignored");
        const mcq = section(preview, "standard_mcq");
        assert.equal(mcq.add, 4, "includes the question under the topic written above (blank cell), by name, and an Urdu one");
        assert.equal(mcq.errors, 2, "an unknown topic and a wrong correct answer");
        assert.equal(mcq.skipped, 1, "the same question twice in one topic");
        assert.match(mcq.problems.map((p) => p.message).join(" "), /Topic "4\.4" was not found/);
        assert.equal(section(preview, "scenario_mcq").add, 2, "the passage is written once and reused");
        const short = section(preview, "short_question");
        assert.equal(short.add, 2);
        assert.equal(short.errors, 1, "a short question with no topic when there are several");
        assert.equal(section(preview, "long_question").present, false, "no Long Questions tab: skipped");
        assert.equal(preview.summary.add, 2 + 4 + 2 + 2);

        const saved = await master.run([file(buffer, "pack.xlsx")], ctx, { save: true, adminId: id() });
        assert.equal(saved.saved, true);
        assert.deepEqual(db.topics.map((t) => t.topicNumber).sort(), ["1.1", "1.2", "1.3"]);
        assert.equal(saved.imported.topics, 2);
        assert.equal(saved.imported.standard_mcq, 4);
        assert.equal(saved.imported.scenario_mcq, 2);
        assert.equal(saved.imported.short_question, 2);
        const motion = db.topics.find((t) => t.topicNumber === "1.3")._id;
        const forces = db.topics.find((t) => t.topicNumber === "1.2")._id;
        const byText = (text) => db.questions.find((q) => q.questionText === text);
        assert.equal(String(byText("What is the unit of force?").topic), String(forces));
        assert.equal(String(byText("Force is a ... quantity").topic), String(forces), "blank Topic uses the topic above");
        assert.equal(byText("Force is a ... quantity").correctOption, "B", "'option b' is read as B");
        assert.equal(String(byText("Speed is distance over ...").topic), String(motion), "a topic written as its name");
        assert.equal(byText("قوت کی اکائی کیا ہے؟").contentLanguage, "ur", "Urdu is detected");
        assert.equal(byText("قوت کی اکائی کیا ہے؟").correctOption, "A", "1 means A");
        assert.equal(byText("What speeds it up?").type, "scenario_mcq");
        assert.equal(String(byText("What speeds it up?").scenario), String(byText("What slows it down?").scenario), "both questions share one scenario");
        assert.equal(db.scenarios.length, 1);
        assert.equal(byText("Define force.").contentType, "short_question");
        assert.equal(byText("Define force.").isImportant, true);
        assert.ok(db.questions.every((q) => String(q.chapter) === String(ctx.chapter) && String(q.subject) === String(ctx.subject)));

        // Uploading the same file again adds nothing twice.
        const again = await master.run([file(buffer, "pack.xlsx")], ctx, { save: true, adminId: id() });
        assert.equal(again.summary.add, 0);
        assert.equal(again.imported.total, 0);
        assert.equal(db.questions.length, 8);
    } finally { db.restore(); }
});

test("chapter pack: a ZIP of separate files, matched by file name; only some files present", async () => {
    const db = fakeDb();
    try {
        const zip = new JSZip();
        zip.file("1 Topics.xlsx", await workbook([["Sheet1", TOPICS]]));
        zip.file("3 Scenario MCQs.xlsx", await workbook([["Sheet1", SCENARIO]]));
        zip.file("__MACOSX/._junk.xlsx", Buffer.from("junk"));
        zip.file("READ ME.txt", "hello");
        const result = await master.run([file(await zip.generateAsync({ type: "nodebuffer" }), "pack.zip")], ctx, { save: true, adminId: id() });
        assert.equal(result.imported.topics, 3);
        assert.equal(result.imported.scenario_mcq, 2);
        assert.equal(section(result, "standard_mcq").present, false);
        assert.equal(section(result, "short_question").present, false);
        assert.equal(db.questions.length, 2);
    } finally { db.restore(); }
});

test("chapter pack: separate Excel files chosen together, and a sheet with an unclear name is read from its headings", async () => {
    const db = fakeDb({ topics: [{ _id: id(), name: "Existing topic", topicNumber: "1.1" }] });
    try {
        const files = [file(await workbook([["Sheet1", MCQS.map((r, i) => (i && r[0] === "" ? ["1.1", ...r.slice(1)] : r))]]), "chemistry mcqs.xlsx"), file(await workbook([["Sheet1", [["Name", "Mark"], ["a", "1"]]]]), "random.xlsx")];
        const result = await master.run(files, ctx);
        assert.equal(section(result, "standard_mcq").present, true);
        assert.match(result.notes.join(" "), /random\.xlsx: could not tell what it holds/);
        assert.equal(section(result, "topics").present, false);
        assert.ok(section(result, "standard_mcq").errors >= 1, "topics 1.2 / 1.3 are not in the chapter because no Topics tab was uploaded");
    } finally { db.restore(); }
});

test("chapter pack: templates (workbook and ZIP) contain every tab or file and read back as empty", async () => {
    const workbookFile = await master.template("workbook");
    assert.match(workbookFile.name, /\.xlsx$/);
    const zipFile = await master.template("zip");
    const zip = await JSZip.loadAsync(zipFile.buffer);
    assert.deepEqual(Object.keys(zip.files).sort(), ["1 Topics.xlsx", "2 MCQs.xlsx", "3 Scenario MCQs.xlsx", "4 Short Questions.xlsx", "5 Long Questions.xlsx", "READ ME.txt"]);
    const db = fakeDb();
    try {
        for (const upload of [file(workbookFile.buffer, workbookFile.name), file(zipFile.buffer, zipFile.name)]) {
            const result = await master.run([upload], ctx);
            assert.equal(result.summary.add + result.summary.errors, 0, "the grey Example rows are ignored");
        }
    } finally { db.restore(); }
});

test("chapter pack: tab and file names, and column headings, are read loosely", () => {
    assert.equal(master.kindFromName("Scenario MCQs"), "scenario_mcq");
    assert.equal(master.kindFromName("3-scenario_mcq.xlsx"), "scenario_mcq");
    assert.equal(master.kindFromName("Short Questions"), "short_question");
    assert.equal(master.kindFromName("LQs"), "long_question");
    assert.equal(master.kindFromName("2 MCQs.xlsx"), "standard_mcq");
    assert.equal(master.kindFromName("Topics"), "topics");
    assert.equal(master.kindFromName("Instructions"), "ignore");
    assert.equal(master.kindFromName("Sheet1"), null);
    const read = master.readQuestionRows([["TOPIC NO.", "Question Text", "optionA", "OPTION  B", "Answer"], ["2.1", "Q?", "x", "y", "b"]], "standard_mcq", "f");
    assert.equal(read.rows.length, 1);
    assert.deepEqual([read.rows[0].topic, read.rows[0].question, read.rows[0].optionA, read.rows[0].optionB, read.rows[0].correct], ["2.1", "Q?", "x", "y", "b"]);
    assert.equal(master.letterOf("(c)", {}), "C");
    assert.equal(master.letterOf("Newton", { optionA: "Joule", optionB: "Newton" }), "B", "the answer written as the option's text");
});

// ---- the three upload formats a teacher downloads: chapter pack, one file per topic, one file ----
const { readSheet } = require("read-excel-file/node");
const bank = require("../src/controllers/questionBankController");
const sheetNames = async (buffer) => (await require("read-excel-file/node").default(buffer)).map((s) => s.sheet);

test("templates: every template tells which headings are required and explains the cognitive level", async () => {
    for (const format of ["workbook", "single"]) {
        const buffer = (await master.template(format, { kind: "short_question" })).buffer;
        const names = await sheetNames(buffer);
        assert.ok(names.includes("Instructions"), `${format} has an Instructions tab`);
        const lines = (await readSheet(buffer, "Instructions")).map((r) => r[0]).join("\n");
        for (const word of ["Knowledge", "Understanding", "Application", "required", "Cognitive"]) assert.ok(lines.includes(word), `${format} instructions mention ${word}`);
    }
    // the importers read the first worksheet of a single file: it must be the data, not the instructions
    for (const kind of ["standard_mcq", "scenario_mcq", "short_question", "long_question"]) {
        const first = (await sheetNames((await master.template("single", { kind })).buffer))[0];
        assert.notEqual(first, "Instructions");
    }
});

test("one file per topic: the template makes a file per topic and kind, named with the topic number", async () => {
    const topics = [{ topicNumber: "7.1", name: "Start" }, { topicNumber: "7.1.1", name: "Concept" }];
    const out = await master.template("topicfiles", { topics });
    const zip = await JSZip.loadAsync(out.buffer);
    const names = Object.keys(zip.files).sort();
    assert.equal(names.length, 8);
    for (const n of ["7.1 MCQs.xlsx", "7.1 Scenario MCQs.xlsx", "7.1.1 Short Questions.xlsx", "7.1.1 Long Questions.xlsx"]) assert.ok(names.includes(n), n);
    assert.equal(master.kindFromName("7.1.1 Scenario MCQs.xlsx"), "scenario_mcq");
    assert.equal(master.kindFromName("7.1.1 Short Questions.xlsx"), "short_question");
    assert.equal(master.kindFromName("7.1.1 Long Questions.xlsx"), "long_question");
    assert.equal(master.kindFromName("7.1.1 MCQs.xlsx"), "standard_mcq");
    const mcq = await readSheet(await zip.file("7.1 MCQs.xlsx").async("nodebuffer"));
    assert.ok(!mcq[0].includes("Topic"), "no Topic column: the topic is the file name");
    assert.ok(mcq[0].includes("Cognitive Level"));
});

test("one file: the friendly headings (and the old code-style ones) are read, the Example row is ignored, levels are checked", async () => {
    const sheet = (rows) => writeXlsxFile([{ data: rows.map((r) => r.map((v) => ({ value: v, type: String }))), sheet: "Data" }]).toBuffer();
    const filled = await sheet([
        ["Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Cognitive Level", "Explanation", "Difficulty"],
        ["Example: ignore me", "a", "b", "c", "d", "A", "Knowledge", "", ""],
        ["What is 2+2?", "3", "4", "5", "6", "B", "Knowledge", "", "easy"],
        ["Why does ice float?", "Less dense", "More dense", "Magic", "Wind", "a", "understanding", "", ""],
        ["No level here", "x", "y", "", "", "A", "", "", ""],
        ["Wrong level", "x", "y", "", "", "A", "Memorise", "", ""],
    ]);
    const rows = bank.rowsFromSheetData(await readSheet(filled));
    assert.equal(rows.length, 4, "the Example row is skipped");
    const checked = rows.map((r) => { const row = bank.normalizeImportRow(r, "standard_mcq", {}); return bank.validateImportRow(row, { topic: "t" }); });
    assert.deepEqual(checked.map((e) => e.length), [0, 0, 1, 1]);
    assert.match(checked[2].join(" "), /ognitive level is required/);
    assert.match(checked[3].join(" "), /Memorise/);
    // a default level fills only the empty cell, never the misspelt one
    const withDefault = rows.map((r) => bank.validateImportRow(bank.normalizeImportRow(r, "standard_mcq", { level: "knowledge" }), { topic: "t" }).length);
    assert.deepEqual(withDefault, [0, 0, 0, 1]);
    // old code-style headings still work
    const oldStyle = bank.rowsFromSheetData(await readSheet(await sheet([["questionText", "optionA", "optionB", "correctOption", "cognitiveLevel"], ["Q?", "x", "y", "A", "Application"]])));
    assert.equal(bank.validateImportRow(bank.normalizeImportRow(oldStyle[0], "standard_mcq", {}), { topic: "t" }).length, 0);
    // a scenario passage written once is shared by the rows below it
    const sc = bank.rowsFromSheetData(await readSheet(await sheet([["Scenario", "Question", "Option A", "Option B", "Correct Answer", "Cognitive Level"], ["Sara runs a shop.", "Q1?", "x", "y", "A", "Knowledge"], ["", "Q2?", "x", "y", "B", "Application"]])));
    assert.equal(sc[1].scenarioText, "Sara runs a shop.");
    assert.ok(sc[1].scenarioTitle);
});

test("chapter pack: a teacher-filled workbook (new layout with Cognitive Level) saves every kind with its level", async () => {
    const db = fakeDb();
    try {
        const base = await master.template("workbook");
        const book = (rowsByTab) => writeXlsxFile(Object.entries(rowsByTab).map(([tab, rows]) => ({ sheet: tab, data: rows.map((r) => r.map((v) => (v === "" ? null : { value: v, type: String }))) }))).toBuffer();
        const pack = await book({
            Topics: [["Topic Number", "Topic Name", "Description", "YouTube Link"], ["7.1", "Start", "", ""], ["7.2", "Grow", "", ""]],
            MCQs: [["Topic", "Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Cognitive Level", "Explanation", "Difficulty"], ["7.1", "Q1?", "a", "b", "c", "d", "A", "Knowledge", "", ""], ["", "Q2?", "a", "b", "c", "d", "B", "Application", "", "hard"]],
            "Short Questions": [["Topic", "Question", "Cognitive Level", "Important"], ["7.2", "Define it.", "Knowledge", "yes"], ["7.2", "Explain it.", "Understanding", "no"]],
            "Long Questions": [["Topic", "Question", "Cognitive Level", "Important"], ["7.2", "Design it.", "Application", ""]],
            "Scenario MCQs": [["Topic", "Scenario", "Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Cognitive Level", "Explanation", "Difficulty"], ["7.1", "Sara runs a shop.", "Sq1?", "a", "b", "", "", "A", "Understanding", "", ""], ["", "", "Sq2?", "a", "b", "", "", "B", "Application", "", ""]],
        });
        assert.ok(base.buffer.length > 0);
        const checked = await master.run([file(pack, "mine.xlsx")], ctx);
        assert.equal(checked.summary.errors, 0, JSON.stringify(checked.summary));
        const saved = await master.run([file(pack, "mine.xlsx")], ctx, { save: true, adminId: id() });
        assert.equal(saved.imported.topics, 2);
        const levels = db.questions.map((q) => q.cognitiveLevel).sort();
        assert.deepEqual(levels, ["application", "application", "application", "knowledge", "knowledge", "understanding", "understanding"]);
        assert.equal(db.questions.length, 7);
    } finally { db.restore(); }
});

test("chapter pack: the older layout without a Cognitive Level column is held back, and a default level fills it", async () => {
    const db = fakeDb({ topics: [{ _id: id(), name: "Start", topicNumber: "7.1" }] });
    try {
        const old = await writeXlsxFile([{ sheet: "Short Questions", data: [["Topic", "Question", "Important"], ["7.1", "Define entrepreneurship.", "yes"]].map((r) => r.map((v) => ({ value: v, type: String }))) }]).toBuffer();
        const held = await master.run([file(old, "old.xlsx")], ctx);
        assert.equal(held.summary.errors, 1);
        assert.match(JSON.stringify(held), /ognitive level/);
        const filled = await master.run([file(old, "old.xlsx")], ctx, { defaultLevel: "knowledge" });
        assert.equal(filled.summary.errors, 0);
        assert.equal(filled.summary.add, 1);
    } finally { db.restore(); }
});

test("chapter workbook: the Topics tab is pre-filled with the chapter's topics and the other tabs are separate", async () => {
    const topics = [{ topicNumber: "7.1", name: "Start", description: "Intro" }, { topicNumber: "7.1.1", name: "Concept" }];
    const out = await master.template("workbook", { topics });
    assert.deepEqual(await sheetNames(out.buffer), ["Instructions", "Topics", "MCQs", "Scenario MCQs", "Short Questions", "Long Questions"]);
    const rows = await readSheet(out.buffer, "Topics");
    assert.deepEqual(rows.slice(1).map((r) => [r[0], r[1]]), [["7.1", "Start"], ["7.1.1", "Concept"]]);
    const db = fakeDb({ topics: topics.map((t) => ({ ...t, _id: id() })) });
    try {
        const result = await master.run([file(out.buffer, out.name)], ctx);
        assert.equal(result.summary.errors, 0);
        assert.equal(result.summary.add, 0, "listed topics already exist and example rows are ignored");
    } finally { db.restore(); }
});
