import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { COGNITIVE, availability, balance, levelTargets, mixProblem, needsByKind, plan, shortages } from "../src/admin/paperMaker/cognitiveMix.js";

const require = createRequire(import.meta.url);
const engine = require("../../server/src/services/paperEngine.js");
const ids = { board: "a".repeat(24), class: "b".repeat(24), subject: "c".repeat(24), chapter: "d".repeat(24) };
const sectionsOf = (list) => list.map((s, i) => ({ id: `S${i + 1}`, attempt: s.total, ...s, name: `Section ${i + 1}` }));
const configOf = (list, mix) => ({ header: {}, scope: { board: ids.board, class: ids.class, subject: ids.subject, chapters: [{ chapter: ids.chapter, weight: 1, quota: {}, topics: [] }] }, sections: sectionsOf(list), options: { cognitiveMix: mix } });

test("the numbers shown on screen are the numbers the server will pick (many shapes and ratios)", () => {
  let checked = 0;
  for (const totals of [[13, 11, 4], [30, 6, 3], [7], [40], [5, 5, 5, 5], [1, 1, 1]]) {
    const sections = totals.map((total, i) => ({ kind: ["mcq", "short", "long"][i % 3], total, marksEach: 1, choice: i % 3 !== 0 }));
    for (const [knowledge, understanding, application] of [[30, 30, 40], [33, 33, 34], [0, 50, 50], [100, 0, 0], [10, 20, 70], [25, 25, 50], [60, 0, 40]]) {
      const mix = { mode: "percent", knowledge, understanding, application, includeUntagged: false, perSection: {} };
      const mine = levelTargets(configOf(sections, mix));
      const theirs = engine.levelTargets(engine.normalizeConfig({ header: {}, scope: { board: ids.board, class: ids.class, subject: ids.subject, chapters: [{ chapter: ids.chapter }] }, sections: sectionsOf(sections), options: { cognitiveMix: mix } }));
      for (const section of sectionsOf(sections)) { assert.deepEqual(mine.get(section.id), theirs.get(section.id), `${totals} ${knowledge}/${understanding}/${application} ${section.id}`); checked += 1; }
    }
  }
  assert.ok(checked > 100);
});

test("a mix is valid only when it adds up to 100", () => {
  assert.equal(mixProblem({ mode: "none" }), "");
  assert.equal(mixProblem({ mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: {} }), "");
  assert.match(mixProblem({ mode: "percent", knowledge: 30, understanding: 30, application: 30, perSection: {} }), /add up to 90%/);
  assert.match(mixProblem({ mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: { S2: { knowledge: 10, understanding: 10, application: 10 } } }), /own cognitive mix adds up to 30%/);
  assert.equal(levelTargets(configOf([{ kind: "mcq", total: 10, marksEach: 1 }], { mode: "percent", knowledge: 50, understanding: 10, application: 10 })).size, 0, "an invalid mix plans nothing");
});

test("the plan gives questions and marks per level, and they add up to the paper", () => {
  const config = configOf([{ kind: "mcq", total: 13, marksEach: 1 }, { kind: "short", total: 11, attempt: 8, marksEach: 2, choice: true }, { kind: "long", total: 4, attempt: 3, marksEach: 5, choice: true }], { mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: {} });
  const result = plan(config);
  assert.equal(result.active, true);
  const paperMarks = 13 + 8 * 2 + 3 * 5;
  assert.ok(Math.abs(result.allMarks - paperMarks) < 0.5, `marks add up (${result.allMarks} vs ${paperMarks})`);
  assert.equal(result.allQuestions, 13 + 22 + 8, "choice sections print two questions per slot");
  const share = (level) => result.totals[level].marks / result.allMarks;
  assert.ok(Math.abs(share("application") - 0.4) < 0.06 && Math.abs(share("knowledge") - 0.3) < 0.06, "paper-wide shares stay near the chosen percentages");
  assert.equal(plan({ ...config, options: {} }).active, false);
});

test("shortages say how many are missing; untagged questions help only when allowed", () => {
  const config = configOf([{ kind: "mcq", total: 20, marksEach: 1 }], { mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: {} });
  const outline = { chapters: [{ _id: ids.chapter, topics: [], levels: { knowledge: { mcq: 20, short: 0, long: 0 }, understanding: { mcq: 20, short: 0, long: 0 }, application: { mcq: 5, short: 0, long: 0 }, untagged: { mcq: 2, short: 0, long: 0 } } }] };
  assert.deepEqual(needsByKind(config).mcq, { knowledge: 6, understanding: 6, application: 8 });
  assert.equal(availability(config, outline).mcq.application, 5);
  assert.deepEqual(shortages(config, outline), [{ kind: "mcq", level: "application", need: 8, have: 5, missing: 3, untaggedUsed: 0 }]);
  const allowed = { ...config, options: { cognitiveMix: { ...config.options.cognitiveMix, includeUntagged: true } } };
  assert.deepEqual(shortages(allowed, outline), [{ kind: "mcq", level: "application", need: 8, have: 7, missing: 1, untaggedUsed: 2 }]);
  const enough = { chapters: [{ _id: ids.chapter, topics: [], levels: { knowledge: { mcq: 9, short: 0, long: 0 }, understanding: { mcq: 9, short: 0, long: 0 }, application: { mcq: 9, short: 0, long: 0 }, untagged: { mcq: 0, short: 0, long: 0 } } }] };
  assert.deepEqual(shortages(config, enough), []);
  // Only the ticked topics count.
  const topicOutline = { chapters: [{ _id: ids.chapter, levels: {}, topics: [{ _id: "t1", levels: { application: { mcq: 1, short: 0, long: 0 } } }, { _id: "t2", levels: { application: { mcq: 40, short: 0, long: 0 } } }] }] };
  const one = { ...config, scope: { ...config.scope, chapters: [{ ...config.scope.chapters[0], topics: ["t1"] }] } };
  assert.equal(availability(one, topicOutline).mcq.application, 1);
});

test("the balance of the picked questions counts levels and marks, and untagged ones separately", () => {
  const config = configOf([{ kind: "mcq", total: 4, marksEach: 1 }, { kind: "short", total: 2, attempt: 2, marksEach: 2, choice: false }], { mode: "none" });
  const questions = { a: { cognitiveLevel: "knowledge" }, b: { cognitiveLevel: "application" }, c: {}, d: { cognitiveLevel: "application" }, e: { cognitiveLevel: "understanding" }, f: { cognitiveLevel: "application" } };
  const result = balance(config, { S1: [{ questions: ["a"] }, { questions: ["b"] }, { questions: ["c"] }, { questions: ["d"] }], S2: [{ questions: ["e"] }, { questions: ["f"] }] }, questions);
  assert.deepEqual(result.counts, { knowledge: 1, understanding: 1, application: 3, untagged: 1 });
  assert.deepEqual(result.marks, { knowledge: 1, understanding: 2, application: 4, untagged: 1 });
  assert.equal(result.all, 6);
  assert.equal(result.allMarks, 8);
  assert.deepEqual(COGNITIVE, ["knowledge", "understanding", "application"]);
});

test("each section separately: the screen and the server agree, and every section must be set", () => {
  const sections = [{ kind: "mcq", total: 13, marksEach: 1 }, { kind: "short", total: 11, attempt: 8, marksEach: 2, choice: true }, { kind: "long", total: 4, attempt: 3, marksEach: 5, choice: true }];
  const mix = { mode: "percent", scope: "sections", knowledge: 30, understanding: 30, application: 40, includeUntagged: false, perSection: { S1: { knowledge: 30, understanding: 40, application: 30 }, S2: { knowledge: 20, understanding: 50, application: 30 }, S3: { knowledge: 0, understanding: 40, application: 60 } } };
  const mine = levelTargets(configOf(sections, mix));
  const theirs = engine.levelTargets(engine.normalizeConfig({ header: {}, scope: { board: ids.board, class: ids.class, subject: ids.subject, chapters: [{ chapter: ids.chapter }] }, sections: sectionsOf(sections), options: { cognitiveMix: mix } }));
  for (const id of ["S1", "S2", "S3"]) assert.deepEqual(mine.get(id), theirs.get(id), id);
  assert.equal(mine.get("S3").knowledge, 0);
  const named = sectionsOf(sections);
  assert.equal(mixProblem(mix, named), "");
  assert.match(mixProblem({ ...mix, perSection: { S1: mix.perSection.S1 } }, named), /Section 2: set its cognitive level mix/);
  assert.match(mixProblem({ ...mix, perSection: { ...mix.perSection, S2: { knowledge: 20, understanding: 50, application: 40 } } }, named), /Section 2: its cognitive levels add up to 110%/);
  assert.equal(mixProblem({ ...mix, knowledge: 1, understanding: 1, application: 1 }, named), "", "the paper-wide numbers are not used per section");
});

test("the live numbers never throw on unusual data (topics ticked but the chapter list has no topics, missing counts, odd saved papers)", () => {
  const config = configOf([{ kind: "mcq", total: 13, marksEach: 1 }, { kind: "short", total: 11, attempt: 11, marksEach: 2, choice: true }], { mode: "percent", knowledge: 30, understanding: 30, application: 40, perSection: {} });
  const ticked = { ...config, scope: { ...config.scope, chapters: [{ chapter: ids.chapter, topics: ["t1"] }] } };
  for (const outline of [undefined, null, {}, { chapters: [] }, { chapters: [{ _id: ids.chapter }] }, { chapters: [{ _id: ids.chapter, topics: null, levels: null }] }, { chapters: [{ _id: ids.chapter, topics: [{ _id: "t1" }], levels: { knowledge: null } }] }]) {
    assert.doesNotThrow(() => shortages(ticked, outline));
    assert.doesNotThrow(() => availability(ticked, outline));
    assert.doesNotThrow(() => shortages(config, outline));
  }
  for (const options of [undefined, {}, { cognitiveMix: null }, { cognitiveMix: { mode: "none" } }, { cognitiveMix: { mode: "percent" } }, { cognitiveMix: { mode: "percent", perSection: null } }]) {
    assert.doesNotThrow(() => plan({ ...config, options }));
    assert.doesNotThrow(() => needsByKind({ ...config, options }));
  }
  assert.doesNotThrow(() => availability({ ...config, scope: {} }, { chapters: [] }), "even a paper without a chapter list");
});
