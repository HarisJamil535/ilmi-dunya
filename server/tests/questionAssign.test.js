const test = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const Question = require("../src/models/Question");
const Topic = require("../src/models/Topic");
const bank = require("../src/controllers/questionBankController");

const id = () => new mongoose.Types.ObjectId();
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
const chain = (get) => { const c = { select: () => c, populate: () => c, sort: (o) => { c.sorted = o; return c; }, skip: () => c, limit: () => c, lean: async () => get(), then: (a, b) => Promise.resolve(get()).then(a, b) }; return c; };
const keep = (model, name) => { const original = model[name]; return () => { model[name] = original; }; };

test("assign to topic: only questions of the topic's chapter move, and a scenario question stays with its passage's topic", async () => {
    const chapter = id(), other = id(), topic = id(), otherTopic = id();
    const questions = [
        { _id: id(), chapter },
        { _id: id(), chapter },
        { _id: id(), chapter: other },
        { _id: id(), chapter, scenario: { topic: otherTopic } },
        { _id: id(), chapter, scenario: { topic } },
    ];
    const restore = [keep(Topic, "findById"), keep(Question, "find"), keep(Question, "updateMany")];
    let update;
    Topic.findById = () => chain(() => ({ _id: topic, chapterId: chapter }));
    Question.find = () => chain(() => questions);
    Question.updateMany = async (filter, change) => { update = { filter, change }; };
    try {
        const out = res();
        await bank.assignQuestionsToTopic({ body: { ids: questions.map((q) => String(q._id)), topic: String(topic) }, admin: { _id: id() } }, out);
        assert.equal(out.body.updated, 3, "two plain questions and the scenario question of this topic");
        assert.equal(out.body.skipped, 2, "another chapter's question and a scenario of another topic");
        assert.deepEqual(update.filter._id.$in.map(String), [questions[0], questions[1], questions[4]].map((q) => String(q._id)));
        assert.equal(String(update.change.$set.topic), String(topic));

        const bad = res();
        await bank.assignQuestionsToTopic({ body: { ids: [], topic: String(topic) } }, bad);
        assert.equal(bad.code, 400);
        const noTopic = res();
        await bank.assignQuestionsToTopic({ body: { ids: [String(id())], topic: "nope" } }, noTopic);
        assert.equal(noTopic.code, 400);
    } finally { restore.forEach((fn) => fn()); }
});

test("question list: sort options and the 'no topic' filter", async () => {
    const restore = [keep(Question, "find"), keep(Question, "countDocuments")];
    let query, sorted;
    Question.find = (filter) => { query = filter; const c = chain(() => []); const sort = c.sort; c.sort = (o) => { sorted = o; return sort(o); }; return c; };
    Question.countDocuments = async () => 0;
    try {
        const run = async (params) => { const out = res(); await bank.getQuestions({ query: params }, out); return out.body; };
        await run({ chapter: String(id()) });
        assert.deepEqual(sorted, { createdAt: 1, _id: 1 }, "oldest first by default, as before");
        await run({ sort: "newest" });
        assert.deepEqual(sorted, { createdAt: -1, _id: -1 });
        await run({ sort: "edited" });
        assert.deepEqual(sorted, { updatedAt: -1, _id: -1 });
        await run({ sort: "az" });
        assert.deepEqual(sorted, { questionText: 1, _id: 1 });
        await run({ sort: "nonsense" });
        assert.deepEqual(sorted, { createdAt: 1, _id: 1 }, "an unknown sort falls back to the default");
        await run({ noTopic: "true", mcqOnly: "true" });
        assert.equal(query.topic, null, "questions with no topic");
    } finally { restore.forEach((fn) => fn()); }
});
