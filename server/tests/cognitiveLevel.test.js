const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const writeXlsxFile = require("write-excel-file/node");
const { readSheet } = require("read-excel-file/node");

const Chapter = require("../src/models/Chapter");
const Topic = require("../src/models/Topic");
const Question = require("../src/models/Question");
const QuestionScenario = require("../src/models/QuestionScenario");
const Board = require("../src/models/Board");
const ClassModel = require("../src/models/Class");
const Group = require("../src/models/Group");
const Subject = require("../src/models/Subject");
const bank = require("../src/controllers/questionBankController");
const master = require("../src/services/masterImport");
const { LEVELS, parseLevel, readLevel } = require("../src/services/cognitive");

const id = () => new mongoose.Types.ObjectId();
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
const chain = (get) => { const c = { select: (s) => { (c.selects ||= []).push(s); return c; }, populate: () => c, sort: () => c, skip: () => c, limit: () => c, lean: async () => get(), then: (a, b) => Promise.resolve(get()).then(a, b) }; return c; };
const keep = (model, name) => { const original = model[name]; return () => { model[name] = original; }; };

test("level words are read case-insensitively; blank and wrong words are told apart", () => {
    assert.deepEqual(LEVELS, ["knowledge", "understanding", "application"]);
    for (const [input, expected] of [["Knowledge", "knowledge"], ["  UNDERSTANDING ", "understanding"], ["application", "application"], ["Application ", "application"]]) assert.equal(parseLevel(input), expected);
    assert.equal(parseLevel("Analysis"), "");
    assert.deepEqual(readLevel(""), { level: "", status: "missing" });
    assert.deepEqual(readLevel(undefined), { level: "", status: "missing" });
    assert.deepEqual(readLevel("Aplication"), { level: "", status: "invalid" });
    assert.deepEqual(readLevel("understanding"), { level: "understanding", status: "ok" });
});

test("the model hides the level by default and only accepts the three words", async () => {
    const path = Question.schema.path("cognitiveLevel");
    assert.equal(path.options.select, false, "never returned unless a query asks with +cognitiveLevel");
    assert.deepEqual(path.enumValues, LEVELS);
    const ok = new Question({ questionText: "q", contentType: "short_question", board: id(), class: id(), subject: id(), cognitiveLevel: "knowledge" });
    assert.equal(ok.validateSync()?.errors?.cognitiveLevel, undefined);
    const bad = new Question({ questionText: "q", contentType: "short_question", board: id(), class: id(), subject: id(), cognitiveLevel: "analysis" });
    assert.ok(bad.validateSync().errors.cognitiveLevel);
    const old = new Question({ questionText: "q", contentType: "short_question", board: id(), class: id(), subject: id() });
    assert.equal(old.validateSync(), undefined, "an old, untagged question is still valid");
});

test("manual form: the level is required on create and edit, and a wrong word is refused", async () => {
    const restore = [keep(Question, "create")];
    let created;
    Question.create = async (payload) => { created = payload; return payload; };
    const base = { contentType: "mcq", questionText: "Q?", options: [{ key: "A", text: "a" }, { key: "B", text: "b" }], correctOption: "A", board: String(id()), class: String(id()), subject: String(id()) };
    try {
        const missing = res();
        await bank.createQuestion({ body: base, admin: { _id: id() } }, missing);
        assert.equal(missing.code, 400);
        assert.match(missing.body.message, /cognitive level/i);
        const wrong = res();
        await bank.createQuestion({ body: { ...base, cognitiveLevel: "Analysis" }, admin: { _id: id() } }, wrong);
        assert.equal(wrong.code, 400);
        assert.match(wrong.body.message, /Knowledge, Understanding or Application/);
        const ok = res();
        await bank.createQuestion({ body: { ...base, cognitiveLevel: "Understanding" }, admin: { _id: id() } }, ok);
        assert.equal(ok.code, 201);
        assert.equal(created.cognitiveLevel, "understanding");
        const edit = res();
        await bank.updateQuestion({ params: { id: String(id()) }, body: base, admin: { _id: id() } }, edit);
        assert.equal(edit.code, 400, "editing needs a level too");
    } finally { restore.forEach((fn) => fn()); }
});

test("per-type Excel import: heading spellings, the file-wide default, and rows that are not saved until fixed", () => {
    const rows = (() => {
        // rowsFromSheetData is internal; read through the preview path with a stand-in database.
        return null;
    })();
    void rows;
    const norm = (source, defaults) => bank.normalizeImportRow({ questionText: "Q", optionA: "a", optionB: "b", correctOption: "a", ...source }, "standard_mcq", defaults);
    const ok = norm({ cognitiveLevel: "KNOWLEDGE" });
    assert.equal(ok.cognitiveLevel, "knowledge");
    assert.deepEqual(bank.validateImportRow(ok, {}), []);
    const missing = norm({ cognitiveLevel: "" });
    assert.match(bank.validateImportRow(missing, {}).join(" "), /Cognitive level is required/);
    const defaulted = norm({ cognitiveLevel: "" }, { level: "application" });
    assert.equal(defaulted.cognitiveLevel, "application");
    assert.deepEqual(bank.validateImportRow(defaulted, {}), []);
    const typo = norm({ cognitiveLevel: "Aplication" }, { level: "application" });
    assert.match(bank.validateImportRow(typo, {}).join(" "), /"Aplication" is not valid/, "a typo is never silently replaced by the default");
    assert.throws(() => bank.requestDefaultLevel({ defaultLevel: "analysis" }), /Knowledge, Understanding or Application/);
    assert.equal(bank.requestDefaultLevel({ defaultLevel: "" }), "");
    assert.equal(bank.requestDefaultLevel({ defaultLevel: "Understanding" }), "understanding");
});

test("per-type Excel templates carry a cognitiveLevel column with sample values", async () => {
    for (const kind of ["standard_mcq", "scenario_mcq", "short_question", "long_question"]) {
        let buffer;
        await bank.downloadImportTemplate({ query: { kind } }, { setHeader() {}, send(value) { buffer = value; } });
        const sheet = await readSheet(buffer);
        const column = sheet[0].indexOf("Cognitive Level");
        assert.ok(column > 0, `${kind} has the column`);
        assert.ok(sheet.slice(1).every((row) => parseLevel(row[column])), `${kind} sample rows use real level words`);
    }
});

// ---- Chapter pack ----
const ctx = { board: id(), class: id(), group: id(), subject: id(), chapter: id() };
const chapter = { _id: ctx.chapter, name: "Forces", chapterNumber: 1, board: ctx.board, class: ctx.class, group: ctx.group, subject: ctx.subject };
function fakeDb() {
    const db = { topics: [{ _id: id(), name: "Forces", topicNumber: "1.1" }], questions: [] };
    const undo = [];
    const patch = (model, name, value) => { undo.push(keep(model, name)); model[name] = value; };
    patch(Board, "findById", () => chain(() => ({}))); patch(ClassModel, "findById", () => chain(() => ({}))); patch(Group, "findById", () => chain(() => ({})));
    patch(Subject, "findOne", () => chain(() => ({}))); patch(Chapter, "findOne", () => chain(() => ({}))); patch(Chapter, "findById", () => chain(() => chapter));
    patch(Topic, "find", () => chain(() => db.topics)); patch(Topic, "findOne", () => chain(() => null));
    patch(Topic, "insertMany", async (docs) => docs.map((d) => ({ ...d, _id: id() })));
    patch(Question, "find", () => chain(() => db.questions));
    patch(Question, "insertMany", async (docs) => { const made = docs.map((d) => ({ ...d, _id: id() })); db.questions.push(...made); return made; });
    patch(QuestionScenario, "findOneAndUpdate", async (f, d) => ({ _id: id(), ...d }));
    db.restore = () => undo.forEach((fn) => fn());
    return db;
}
const sheetOf = (name, rows) => ({ sheet: name, data: rows.map((r, i) => r.map((value) => (i === 0 ? { value, type: String } : value === "" ? null : { value: String(value), type: String }))) });
const sheetRun = (files, options = {}) => master.run(files, ctx, options);

test("chapter pack: a missing level is flagged and not saved; a default fills only blanks; a typo is always flagged", async () => {
    const db = fakeDb();
    try {
        const buffer = await writeXlsxFile([sheetOf("MCQs", [
            ["Topic", "Question", "Option A", "Option B", "Correct Answer", "cognitive_level"],
            ["1.1", "Has a level", "a", "b", "A", "Knowledge"],
            ["1.1", "No level here", "a", "b", "A", ""],
            ["1.1", "Misspelt level", "a", "b", "A", "Aplication"],
        ]), sheetOf("Short Questions", [["Topic", "Question", "Cognitive Level"], ["1.1", "Define work.", "UNDERSTANDING"], ["1.1", "State power.", ""]])]).toBuffer();
        const files = [{ buffer, originalname: "pack.xlsx" }];
        const plain = await sheetRun(files);
        const mcq = plain.sections.find((s) => s.kind === "standard_mcq");
        assert.deepEqual([mcq.add, mcq.errors], [1, 2], "only the row with a valid level is ready");
        assert.match(mcq.problems.map((p) => p.message).join(" | "), /Cognitive level is required/);
        assert.match(mcq.problems.map((p) => p.message).join(" | "), /"Aplication" is not valid/);
        assert.equal(plain.sections.find((s) => s.kind === "short_question").add, 1);

        const withDefault = await sheetRun(files, { defaultLevel: "knowledge" });
        const mcq2 = withDefault.sections.find((s) => s.kind === "standard_mcq");
        assert.deepEqual([mcq2.add, mcq2.errors], [2, 1], "the blank takes the default; the typo still needs fixing");
        assert.equal(withDefault.sections.find((s) => s.kind === "short_question").add, 2);

        const saved = await sheetRun(files, { save: true, defaultLevel: "application" });
        assert.equal(saved.imported.total, 4);
        const level = (text) => db.questions.find((q) => q.questionText === text).cognitiveLevel;
        assert.equal(level("Has a level"), "knowledge");
        assert.equal(level("No level here"), "application");
        assert.equal(level("Define work."), "understanding");
        assert.equal(level("State power."), "application");
        assert.ok(!db.questions.some((q) => q.questionText === "Misspelt level"), "the typo row was not saved");
    } finally { db.restore(); }
});

// ---- bulk change ----
test("bulk change: selected questions, clearing, and 'everything matching' only with the number the admin saw", async () => {
    const restore = [keep(Question, "updateMany"), keep(Question, "find")];
    const ids = [String(id()), String(id())];
    let call;
    Question.updateMany = async (filter, change) => { call = { filter, change }; return { modifiedCount: ids.length }; };
    Question.find = () => chain(() => ids.map((value) => ({ _id: value })));
    try {
        const ok = res();
        await bank.setCognitiveLevel({ body: { ids, level: "Application" }, admin: { _id: id() } }, ok);
        assert.deepEqual([ok.code, ok.body.updated], [200, 2]);
        assert.equal(call.change.$set.cognitiveLevel, "application");
        const cleared = res();
        await bank.setCognitiveLevel({ body: { ids, level: "" }, admin: { _id: id() } }, cleared);
        assert.ok("cognitiveLevel" in call.change.$unset, "level '' removes the level");
        const wrong = res();
        await bank.setCognitiveLevel({ body: { ids, level: "analysis" } }, wrong);
        assert.equal(wrong.code, 400);
        const none = res();
        await bank.setCognitiveLevel({ body: { ids: [], level: "knowledge" } }, none);
        assert.equal(none.code, 400);
        const open = res();
        await bank.setCognitiveLevel({ body: { allMatching: true, filters: {}, expectedTotal: 2, level: "knowledge" } }, open);
        assert.equal(open.code, 400, "needs a syllabus filter");
        const stale = res();
        await bank.setCognitiveLevel({ body: { allMatching: true, filters: { chapter: String(id()) }, expectedTotal: 5, level: "knowledge" } }, stale);
        assert.equal(stale.code, 409);
        const exact = res();
        await bank.setCognitiveLevel({ body: { allMatching: true, filters: { chapter: String(id()) }, expectedTotal: 2, level: "knowledge" }, admin: { _id: id() } }, exact);
        assert.equal(exact.code, 200);
    } finally { restore.forEach((fn) => fn()); }
});

test("question list: asks for the level (admins only) and filters by it, including untagged", async () => {
    const restore = [keep(Question, "find"), keep(Question, "countDocuments")];
    let filter, selects;
    Question.find = (f) => { filter = f; const c = chain(() => []); selects = c; return c; };
    Question.countDocuments = async () => 0;
    try {
        const out = res();
        await bank.getQuestions({ query: { cognitive: "application" } }, out);
        assert.equal(filter.cognitiveLevel, "application");
        assert.ok(selects.selects.includes("+cognitiveLevel"), "the admin list opts in to the hidden field");
        await bank.getQuestions({ query: { cognitive: "untagged" } }, res());
        assert.equal(filter.cognitiveLevel, null);
        await bank.getQuestions({ query: { cognitive: "bogus" } }, res());
        assert.equal("cognitiveLevel" in filter, false, "an unknown value is ignored");
    } finally { restore.forEach((fn) => fn()); }
});

// ---- students must never see it ----
const SERVER_SRC = path.join(__dirname, "..", "src");
const CLIENT_SRC = path.join(__dirname, "..", "..", "client", "src");
const walk = (dir, out = []) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full, out); else if (/\.(js|jsx|cjs|mjs)$/.test(entry.name)) out.push(full); } return out; };

// Every server file that mentions the level. A new file here must be reviewed: is it admin-only?
const SERVER_ALLOWED = [
    "controllers/assessmentController.js", // admin branch only: select: req.admin ? "+cognitiveLevel" : ...
    "controllers/masterImportController.js",
    "controllers/paperController.js", // admin paper maker
    "controllers/questionBankController.js", // admin question bank
    "models/Question.js",
    "routes/questionBankRoutes.js", // admin route: bulk change
    "services/cognitive.js",
    "services/masterImport.js", // admin upload
    "services/paperEngine.js", // admin paper maker
    "services/tosDocument.js", // teacher's Table of Specifications (admin paper maker)
];

test("students cannot receive the level: only reviewed admin files may mention it on the server", () => {
    const found = walk(SERVER_SRC).filter((file) => /cognitive/i.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(SERVER_SRC, file).replace(/\\/g, "/")).sort();
    const unexpected = found.filter((file) => !SERVER_ALLOWED.includes(file));
    assert.deepEqual(unexpected, [], `These files mention the cognitive level but are not on the reviewed admin list: ${unexpected.join(", ")}`);
});

test("students cannot receive the level: no student-side screen, shared component or public page code mentions it", () => {
    const folders = ["student", "shared", "seo", "components", "context", "hooks", "api", "auth"].map((name) => path.join(CLIENT_SRC, name)).filter((dir) => fs.existsSync(dir));
    const hits = folders.flatMap((dir) => walk(dir)).filter((file) => /cognitive/i.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(CLIENT_SRC, file));
    assert.deepEqual(hits, []);
});

test("students cannot receive the level: test, attempt and result queries never ask for it", () => {
    const attempts = fs.readFileSync(path.join(SERVER_SRC, "controllers", "attemptController.js"), "utf8");
    assert.doesNotMatch(attempts, /cognitive/i);
    // The result page lists its fields; before, it loaded the whole question.
    assert.match(attempts, /resultQuestionSelect = "[^"]+"/);
    const assessments = fs.readFileSync(path.join(SERVER_SRC, "controllers", "assessmentController.js"), "utf8");
    const lines = assessments.split("\n").filter((line) => /cognitive/i.test(line) && !line.trim().startsWith("//"));
    assert.ok(lines.length >= 1 && lines.every((line) => /req\.admin \?/.test(line)), "only the admin branch of the test view asks for the level");
    // Every public / SEO query lists its fields explicitly.
    for (const file of ["services/publicPages.js", "services/seoPages.js"]) assert.doesNotMatch(fs.readFileSync(path.join(SERVER_SRC, file), "utf8"), /cognitive/i);
    // The paper exports (what students sit) must not print it either.
    for (const file of ["services/paperDocx.js", "services/paperPdf.js"]) assert.doesNotMatch(fs.readFileSync(path.join(SERVER_SRC, file), "utf8"), /cognitive/i);
});
