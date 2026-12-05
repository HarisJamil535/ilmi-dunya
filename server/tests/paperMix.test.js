const test = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const engine = require("../src/services/paperEngine");

const id = () => String(new mongoose.Types.ObjectId());
const board = id(), klass = id(), subject = id(), c1 = id(), c2 = id();
const LV = ["knowledge", "understanding", "application"];

let n = 0;
const mcq = (chapter, level, extra = {}) => ({ _id: id(), contentType: "mcq", questionText: `MCQ ${++n}`, options: [{ key: "A", text: "a" }, { key: "B", text: "b" }], correctOption: "A", chapter, topic: id(), cognitiveLevel: level, ...extra });
const written = (kind, chapter, level) => ({ _id: id(), contentType: kind, questionText: `${kind} ${++n}`, chapter, topic: id(), cognitiveLevel: level });
const many = (count, make) => Array.from({ length: count }, make);

function bankOf({ k = 30, u = 30, a = 30, untagged = 0 } = {}) {
    const chapters = [c1, c2];
    const mcqs = [];
    for (const [level, count] of [["knowledge", k], ["understanding", u], ["application", a]]) for (let i = 0; i < count; i++) mcqs.push(mcq(chapters[i % 2], level));
    for (let i = 0; i < untagged; i++) mcqs.push(mcq(chapters[i % 2], undefined));
    const shorts = [], longs = [];
    for (const level of LV) for (let i = 0; i < 12; i++) { shorts.push(written("short_question", chapters[i % 2], level)); longs.push(written("long_question", chapters[i % 2], level)); }
    return [...mcqs, ...shorts, ...longs];
}
const configOf = (sections, mix) => engine.normalizeConfig({
    header: {}, scope: { board, class: klass, subject, chapters: [{ chapter: c1 }, { chapter: c2 }] },
    sections, options: mix ? { cognitiveMix: mix } : {},
});
const byId = bank => new Map(bank.map(q => [q._id, q]));
const tally = (selection, sectionId, bank) => {
    const lookup = byId(bank);
    const out = { knowledge: 0, understanding: 0, application: 0, untagged: 0 };
    for (const slot of selection[sectionId]) for (const q of slot.questions) out[lookup.get(String(q)).cognitiveLevel || "untagged"] += 1;
    return out;
};
const run = (config, bank, options = {}) => engine.generateSelection(config, bank, { seed: "s1", ...options });
const SECTION_A = { kind: "mcq", name: "Section A", total: 20, marksEach: 1 };

test("percent mix: 30/30/40 of 20 MCQs gives exactly 6, 6 and 8", () => {
    const bank = bankOf();
    const config = configOf([SECTION_A], { mode: "percent", knowledge: 30, understanding: 30, application: 40 });
    const { selection, warnings } = run(config, bank);
    assert.deepEqual(tally(selection, "S1", bank), { knowledge: 6, understanding: 6, application: 8, untagged: 0 });
    assert.equal(selection.S1.reduce((s, slot) => s + slot.questions.length, 0), 20);
    assert.deepEqual(warnings, []);
});

test("any ratio works, including odd ones, and the counts always add up to the section total", () => {
    const bank = bankOf({ k: 40, u: 40, a: 40 });
    for (const [k, u, a] of [[33, 33, 34], [10, 20, 70], [0, 50, 50], [100, 0, 0], [25, 0, 75], [5, 5, 90]]) {
        const config = configOf([{ ...SECTION_A, total: 17 }], { mode: "percent", knowledge: k, understanding: u, application: a });
        const { selection } = run(config, bank);
        const got = tally(selection, "S1", bank);
        assert.equal(got.knowledge + got.understanding + got.application, 17, `${k}/${u}/${a}`);
        for (const [level, pct] of [["knowledge", k], ["understanding", u], ["application", a]]) assert.ok(Math.abs(got[level] - 17 * pct / 100) <= 1, `${level} ${pct}% of 17 is within one question: ${got[level]}`);
    }
});

test("only the chosen levels are used, in any ratio", () => {
    const bank = bankOf();
    const config = configOf([SECTION_A, { kind: "short", name: "Section B", total: 6, attempt: 6, marksEach: 2 }, { kind: "long", name: "Section C", total: 4, attempt: 4, marksEach: 5 }], { mode: "levels", knowledge: 0, understanding: 40, application: 60 });
    const { selection } = run(config, bank);
    for (const id of ["S1", "S2", "S3"]) {
        const got = tally(selection, id, bank);
        assert.equal(got.knowledge, 0, `${id} has no Knowledge`);
        assert.equal(got.untagged, 0);
    }
    assert.deepEqual(tally(selection, "S1", bank), { knowledge: 0, understanding: 8, application: 12, untagged: 0 });
});

test("written sections follow the mix too, including OR choices where each slot holds two questions", () => {
    const bank = bankOf();
    const config = configOf([{ kind: "short", name: "Section B", total: 10, attempt: 8, marksEach: 2, choice: true }], { mode: "percent", knowledge: 20, understanding: 50, application: 30 });
    const { selection, warnings } = run(config, bank);
    assert.equal(selection.S1.length, 10);
    assert.ok(selection.S1.every(slot => slot.questions.length === 2), "every slot is an OR pair");
    const got = tally(selection, "S1", bank);
    assert.deepEqual([got.knowledge, got.understanding, got.application], [4, 10, 6]);
    assert.deepEqual(warnings, []);
});

test("a level the bank cannot fill is reported with how many are missing, and the paper is still complete", () => {
    const bank = bankOf({ k: 30, u: 30, a: 10 });
    const config = configOf([{ ...SECTION_A, total: 30 }], { mode: "percent", knowledge: 30, understanding: 30, application: 40 });
    const { selection, warnings } = run(config, bank);
    const got = tally(selection, "S1", bank);
    assert.equal(got.knowledge + got.understanding + got.application, 30, "filled with the other levels");
    assert.equal(got.application, 10);
    const note = warnings.map(w => w.message).join(" ");
    assert.match(note, /Application needs 12 but only 10 could be picked \(2 short\)/);
});

test("untagged questions are never used unless allowed, and then only fill gaps and are reported", () => {
    const bank = bankOf({ k: 3, u: 40, a: 40, untagged: 30 });
    const mix = { mode: "percent", knowledge: 50, understanding: 25, application: 25 };
    const without = run(configOf([SECTION_A], mix), bank);
    assert.equal(tally(without.selection, "S1", bank).untagged, 0);
    assert.match(without.warnings.map(w => w.message).join(" "), /Knowledge needs 10 but only 3 could be picked/);
    const withUntagged = run(configOf([SECTION_A], { ...mix, includeUntagged: true }), bank);
    const got = tally(withUntagged.selection, "S1", bank);
    assert.ok(got.untagged > 0 && got.knowledge === 3, "untagged questions fill the gap");
    assert.match(withUntagged.warnings.map(w => w.message).join(" "), /untagged question/);
    // Only untagged questions exist and no mix is chosen: they are used as before.
    const onlyUntagged = bankOf({ k: 0, u: 0, a: 0, untagged: 30 });
    const noMix = run(configOf([SECTION_A]), onlyUntagged);
    assert.equal(tally(noMix.selection, "S1", onlyUntagged).untagged, 20, "no mix: untagged questions are used as always");
});

test("a section can have its own mix, and the rounding is carried across sections", () => {
    const bank = bankOf({ k: 60, u: 60, a: 60 });
    const sections = [{ kind: "mcq", name: "Section A", total: 13, marksEach: 1 }, { kind: "short", name: "Section B", total: 11, attempt: 11, marksEach: 2 }, { kind: "long", name: "Section C", total: 4, attempt: 4, marksEach: 5 }];
    const config = configOf(sections, { mode: "percent", knowledge: 30, understanding: 30, application: 40 });
    const targets = engine.levelTargets(config);
    const totals = { knowledge: 0, understanding: 0, application: 0 };
    for (const section of sections.map((s, i) => `S${i + 1}`)) for (const level of LV) totals[level] += targets.get(section)[level];
    assert.equal(totals.knowledge + totals.understanding + totals.application, 28);
    assert.ok(Math.abs(totals.knowledge - 8.4) < 1 && Math.abs(totals.application - 11.2) < 1, `paper-wide totals stay close: ${JSON.stringify(totals)}`);
    const own = configOf(sections, { mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: { S3: { knowledge: 0, understanding: 0, application: 100 } } });
    const { selection } = run(own, bank);
    assert.deepEqual(tally(selection, "S3", bank), { knowledge: 0, understanding: 0, application: 4, untagged: 0 }, "Section C uses its own mix");
});

test("questions the teacher already chose count towards the mix, and the rest fill the difference", () => {
    const bank = bankOf();
    const config = configOf([SECTION_A], { mode: "percent", knowledge: 25, understanding: 25, application: 50 });
    const chosen = bank.filter(q => q.contentType === "mcq" && q.cognitiveLevel === "application").slice(0, 6);
    const { selection } = run(config, bank, { keep: { S1: chosen.map(q => ({ questions: [q._id] })) } });
    const got = tally(selection, "S1", bank);
    assert.deepEqual([got.knowledge, got.understanding, got.application], [5, 5, 10]);
    for (const q of chosen) assert.ok(selection.S1.some(slot => slot.questions.includes(q._id)), "the chosen questions stay");
});

test("a scenario with its questions is never split, and the level counts include every question of it", () => {
    const scenario = id();
    const unit = [mcq(c1, "application", { scenario }), mcq(c1, "application", { scenario }), mcq(c1, "knowledge", { scenario })];
    const bank = [...unit, ...bankOf({ k: 20, u: 20, a: 20 }).filter(q => q.contentType === "mcq")];
    const config = configOf([{ ...SECTION_A, total: 10 }], { mode: "percent", knowledge: 40, understanding: 30, application: 30 });
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
        const { selection } = run(config, bank, { seed });
        const slot = selection.S1.find(item => item.scenario);
        if (slot) assert.deepEqual([...slot.questions].sort(), unit.map(q => q._id).sort(), "all three questions of the scenario travel together");
        assert.equal(selection.S1.reduce((sum, s) => sum + s.questions.length, 0), 10);
    }
});

test("no mix: the paper is exactly what it was before (mode none and no setting give the same selection)", () => {
    const bank = bankOf({ k: 20, u: 20, a: 20, untagged: 10 });
    const sections = [SECTION_A, { kind: "short", name: "Section B", total: 5, marksEach: 2 }];
    const a = run(configOf(sections), bank);
    const b = run(configOf(sections, { mode: "none", knowledge: 10, understanding: 10, application: 80 }), bank);
    assert.deepEqual(a.selection, b.selection);
    assert.equal(configOf(sections).options.cognitiveMix.mode, "none");
});

test("the mix must be valid", () => {
    const bad = mix => () => configOf([SECTION_A], mix);
    assert.throws(bad({ mode: "percent", knowledge: 30, understanding: 30, application: 30 }), /add up to 90%, they must add up to 100%/);
    assert.throws(bad({ mode: "percent", knowledge: -10, understanding: 60, application: 50 }), /between 0% and 100%/);
    assert.throws(bad({ mode: "percent", knowledge: 50, understanding: 50, application: 50 }), /150%/);
    assert.throws(bad({ mode: "percent", knowledge: 50, understanding: 50, application: 0, perSection: { S1: { knowledge: 10, understanding: 10, application: 10 } } }), /Section A cognitive level mix: .*30%/);
    assert.doesNotThrow(bad({ mode: "levels", knowledge: 0, understanding: 0, application: 100 }));
});

test("the level is never part of the printed paper", () => {
    const bank = bankOf();
    const config = configOf([SECTION_A], { mode: "percent", knowledge: 30, understanding: 30, application: 40 });
    const { selection } = run(config, bank);
    const paper = engine.buildPaper(config, selection, bank.map(({ cognitiveLevel, ...rest }) => rest), "A", { seed: "s", scenarios: {} });
    assert.doesNotMatch(JSON.stringify(paper), /cognitive|knowledge|understanding|application/i);
    const withLevel = engine.buildPaper(config, selection, bank, "A", { seed: "s", scenarios: {} });
    assert.doesNotMatch(JSON.stringify(withLevel), /cognitive|"knowledge"|"understanding"|"application"/i, "even if a question still carried it, the built paper does not");
});

// ---- OR questions: both sides at the same cognitive level, and from different chapters ----
const orSection = (extra = {}) => ({ kind: "short", name: "Section B", total: 8, attempt: 6, marksEach: 2, choice: true, choiceRule: "different", sameLevel: true, ...extra });
const pairsOf = (selection, bank, id = "S1") => { const lookup = byId(bank); return selection[id].map(slot => slot.questions.map(q => lookup.get(String(q)))); };

test("OR questions: with 'same cognitive level' on, both sides always share a level and come from different chapters", () => {
    const bank = bankOf();
    for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
        const { selection, warnings } = run(configOf([orSection()]), bank, { seed });
        const pairs = pairsOf(selection, bank);
        assert.equal(pairs.length, 8, `${seed}: all 8 OR questions made`);
        for (const [left, right] of pairs) {
            assert.equal(left.cognitiveLevel, right.cognitiveLevel, `${seed}: same level on both sides`);
            assert.notEqual(left.chapter, right.chapter, `${seed}: different chapters`);
        }
        assert.deepEqual(warnings, []);
    }
});

test("OR questions: the rule also works with a level mix, for long questions, and with 'any chapter'", () => {
    const bank = bankOf();
    const mixed = configOf([orSection({ kind: "long", name: "Section C", total: 6, attempt: 4, marksEach: 5 })], { mode: "percent", knowledge: 0, understanding: 50, application: 50 });
    const { selection } = run(mixed, bank, { seed: "m" });
    const pairs = pairsOf(selection, bank);
    assert.equal(pairs.length, 6);
    assert.ok(pairs.every(([a, b]) => a.cognitiveLevel === b.cognitiveLevel && a.cognitiveLevel !== "knowledge"));
    assert.deepEqual(tally(selection, "S1", bank), { knowledge: 0, understanding: 6, application: 6, untagged: 0 }, "3 Understanding pairs and 3 Application pairs");
    const any = run(configOf([orSection({ choiceRule: "any" })]), bank, { seed: "n" });
    assert.ok(pairsOf(any.selection, bank).every(([a, b]) => a.cognitiveLevel === b.cognitiveLevel));
});

test("OR questions: with the rule off, pairs are made exactly as before", () => {
    const bank = bankOf();
    const off = run(configOf([orSection({ sameLevel: false })]), bank, { seed: "z" });
    const before = run(configOf([{ kind: "short", name: "Section B", total: 8, attempt: 6, marksEach: 2, choice: true, choiceRule: "different" }]), bank, { seed: "z" });
    assert.deepEqual(off.selection, before.selection);
    assert.equal(configOf([orSection({ choice: false })]).sections[0].sameLevel, false, "no OR questions, no rule");
});

test("OR questions: when a level has an odd question with no partner, it is left out and the teacher is told", () => {
    // Only 3 Knowledge short questions exist: one of them can never get a Knowledge partner.
    const shorts = (level, count, chapters) => Array.from({ length: count }, (_, i) => written("short_question", chapters[i % chapters.length], level));
    const bank = [...shorts("knowledge", 3, [c1, c2]), ...shorts("understanding", 4, [c1, c2])];
    const { selection, warnings } = run(configOf([orSection({ total: 3, attempt: 3 })]), bank, { seed: "odd" });
    const pairs = pairsOf(selection, bank);
    assert.equal(pairs.length, 3);
    assert.ok(pairs.every(([a, b]) => a.cognitiveLevel === b.cognitiveLevel), "never a mixed pair");
    const note = warnings.map(w => w.message).join(" ");
    assert.doesNotMatch(note, /no partner/, "a partner was found among the other questions");
    const tiny = [...shorts("knowledge", 1, [c1]), ...shorts("understanding", 2, [c1, c2])];
    const result = run(configOf([orSection({ total: 2, attempt: 2 })]), tiny, { seed: "t" });
    assert.match(result.warnings.map(w => w.message).join(" "), /had no partner of the same cognitive level/);
    assert.equal(pairsOf(result.selection, tiny).length, 1, "only the Understanding pair can be made");
    assert.ok(pairsOf(result.selection, tiny).every(([a, b]) => a.cognitiveLevel === b.cognitiveLevel));
});

test("OR questions stress test: 60 random banks and papers, the rules hold for every pair", () => {
    let pairsChecked = 0;
    for (let round = 0; round < 60; round++) {
        const random = engine.rng(`bank-${round}`);
        const chapterIds = [c1, c2, id()];
        const bank = [];
        for (const kind of ["short_question", "long_question"]) for (let i = 0; i < 10 + Math.floor(random() * 30); i++) bank.push(written(kind, chapterIds[Math.floor(random() * 3)], LV[Math.floor(random() * 3)]));
        const shortTotal = 2 + Math.floor(random() * 6);
        const sections = [orSection({ total: shortTotal, attempt: shortTotal }), orSection({ kind: "long", name: "Section C", total: 1 + Math.floor(random() * 4), attempt: 1, choiceRule: random() < 0.7 ? "different" : "any" })];
        const config = engine.normalizeConfig({ header: {}, scope: { board, class: klass, subject, chapters: chapterIds.map(chapter => ({ chapter })) }, sections, options: random() < 0.5 ? {} : { cognitiveMix: { mode: "percent", knowledge: 20, understanding: 40, application: 40 } } });
        const { selection, warnings } = run(config, bank, { seed: `paper-${round}` });
        const notes = warnings.map(w => w.message).join(" ");
        for (const section of config.sections) {
            for (const [a, b] of pairsOf(selection, bank, section.id)) {
                pairsChecked += 1;
                assert.ok(b, `round ${round}: every OR question has two sides`);
                assert.equal(a.cognitiveLevel, b.cognitiveLevel, `round ${round}: same level`);
                if (section.choiceRule === "different" && a.chapter === b.chapter) assert.match(notes, /could not use different chapters/, `round ${round}: a same-chapter pair is always reported`);
            }
        }
    }
    assert.ok(pairsChecked > 300, `${pairsChecked} OR pairs checked`);
});
