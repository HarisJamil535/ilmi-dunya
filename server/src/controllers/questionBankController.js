const Question = require("../models/Question");
const Assessment = require("../models/Assessment");
const QuestionScenario = require("../models/QuestionScenario");
const Board = require("../models/Board");
const ClassModel = require("../models/Class");
const Group = require("../models/Group");
const Subject = require("../models/Subject");
const Chapter = require("../models/Chapter");
const Topic = require("../models/Topic");
const mongoose = require("mongoose");
const { LEVELS, parseLevel, readLevel, LEVEL_HELP } = require("../services/cognitive");
const { readSheet } = require("read-excel-file/node");
const writeXlsxFile = require("write-excel-file/node");

const parseTags = (tags) => {
    if (Array.isArray(tags)) return tags.map((tag) => String(tag).trim()).filter(Boolean);
    if (typeof tags === "string") return tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    return [];
};

// Friendly Excel headings ("Question", "Option A", "Cognitive Level") and the older code-style ones (questionText, optionA…).
const SHEET_FIELDS = {
    questiontext: "questionText", question: "questionText", mcq: "questionText",
    optiona: "optionA", optionb: "optionB", optionc: "optionC", optiond: "optionD",
    correctoption: "correctOption", correctanswer: "correctOption", correct: "correctOption", answer: "correctOption",
    cognitivelevel: "cognitiveLevel", cognitive: "cognitiveLevel",
    explanation: "explanation", difficulty: "difficulty", language: "language",
    isimportant: "isImportant", important: "isImportant",
    scenariotitle: "scenarioTitle", scenariotext: "scenarioText", scenario: "scenarioText", passage: "scenarioText",
    marks: "marks", examyear: "examYear", examsession: "examSession",
};
const rowsFromSheetData = (sheetData) => {
    if (!Array.isArray(sheetData) || !Array.isArray(sheetData[0])) {
        throw new Error("The first worksheet is empty. Add the column headings and at least one question.");
    }
    const headers = (sheetData[0] || []).map((header) => {
        const text = String(header || "").trim();
        return SHEET_FIELDS[text.toLowerCase().replace(/[^a-z]/g, "")] || text;
    });
    const missing = ["questionText"].filter((header) => !headers.includes(header));
    if (missing.length) throw new Error("The Question column was not found. Keep the headings of the downloaded template (Question, Option A, Cognitive Level…).");
    let scenarioText = "", scenarioTitle = "";
    return sheetData.slice(1).map((row) => {
        const item = {};
        headers.forEach((header, index) => {
            if (header) item[header] = row[index] ?? "";
        });
        // The passage of a scenario is written once; the rows below it use the same one.
        if (String(item.scenarioText || "").trim()) { scenarioText = item.scenarioText; scenarioTitle = item.scenarioTitle || ""; }
        else if (scenarioText && "scenarioText" in item) { item.scenarioText = scenarioText; item.scenarioTitle = item.scenarioTitle || scenarioTitle; }
        if (item.scenarioText && !String(item.scenarioTitle || "").trim()) item.scenarioTitle = String(item.scenarioText).replace(/\s+/g, " ").slice(0, 60).trim();
        return item;
    }).filter((item) => !/^example\s*[:：]/i.test(String(item.questionText || "").trim()) && Object.values(item).some((value) => String(value || "").trim()));
};

const sheetFromRows = (name, rows) => {
    const headers = Object.keys(rows[0] || { value: "" });
    return {
        sheet: name,
        columns: headers.map((header) => ({ width: Math.min(Math.max(header.length + 6, 16), 42) })),
        stickyRowsCount: 1,
        data: [
            headers.map((header) => ({
                value: header,
                fontWeight: "bold",
                backgroundColor: "#EFF6FF",
            })),
            ...rows.map((row) => headers.map((header) => row[header] ?? "")),
        ],
    };
};

const buildQuestionFilter = (query) => {
    const filter = {};
    ["board", "class", "group", "subject", "chapter", "topic", "type", "difficulty", "status"].forEach((key) => {
        if (query[key]) filter[key] = query[key];
    });
    if (query.contentType) filter.contentType = query.contentType;
    if (!query.status && query.includeArchived !== "true") filter.status = { $ne: "archived" };
    if (query.mcqOnly === "true") filter.contentType = { $nin: ["long_question", "short_question"] };
    if (query.search) filter.$text = { $search: query.search };
    // Questions saved without a topic (they are in no topic test until they are assigned to one).
    if (query.noTopic === "true") filter.topic = null;
    // Cognitive level filter: knowledge | understanding | application | untagged.
    if (query.cognitive === "untagged") filter.cognitiveLevel = null;
    else if (LEVELS.includes(query.cognitive)) filter.cognitiveLevel = query.cognitive;
    return filter;
};

// The list order. The default keeps the question bank append-only: newly added questions follow older ones.
const QUESTION_SORTS = {
    oldest: { createdAt: 1, _id: 1 },
    newest: { createdAt: -1, _id: -1 },
    edited: { updatedAt: -1, _id: -1 },
    az: { questionText: 1, _id: 1 },
    important: { isImportant: -1, createdAt: -1, _id: -1 },
};

const publishedQuestionFilter = async (query) => {
    const filter = buildQuestionFilter(query);
    if (query.publishedOnly === "true") {
        const scope = { status: "published", isAutoGenerated: { $ne: true }, createdBy: { $exists: true } };
        for (const key of ["board", "class", "group", "subject", "chapter", "topic"]) {
            if (query[key]) scope[key] = query[key];
        }
        filter._id = { $in: await Assessment.distinct("questions.question", scope) };
    }
    return filter;
};

const cleanQuestionPayload = (body, adminId) => {
    const importance = body.isImportant;
    if (importance !== undefined && importance !== "" && ![true, false, "true", "false", "yes", "no", 1, 0, "1", "0"].includes(importance)) throw new Error("Important must be true or false.");
    const imageUrls = body.imageUrls === undefined ? [] : body.imageUrls;
    if (!Array.isArray(imageUrls) || imageUrls.length > 1 || imageUrls.some(url => typeof url !== "string" || !/^\/api\/questions\/images\/[a-f\d]{24}$/.test(url))) {
        throw new Error("Choose one uploaded JPG, PNG or WebP diagram for this question.");
    }
    if (body.imageAlt !== undefined && typeof body.imageAlt !== "string") throw new Error("Describe the uploaded diagram in text.");
    const imageAlt = String(body.imageAlt || "").trim();
    if (imageAlt.length > 240 || (imageUrls.length && !imageAlt)) throw new Error("Describe the uploaded diagram in 240 characters or fewer.");
    const payload = {
        ...body,
        ...(importance === undefined ? {} : { isImportant: [true, "true", "yes", 1, "1"].includes(importance) }),
        imageUrls,
        imageAlt,
        tags: parseTags(body.tags),
        createdBy: adminId,
        updatedBy: adminId,
    };

    ["group", "chapter", "topic", "scenario"].forEach((key) => {
        if (payload[key] === "") delete payload[key];
    });

    payload.options = (payload.options || [])
        .map((option) => ({
            key: String(option.key || "").trim().toUpperCase(),
            text: String(option.text || "").trim(),
        }))
        .filter((option) => option.key && option.text);

    payload.correctOption = String(payload.correctOption || "").trim().toUpperCase();
    payload.contentLanguage = body.contentLanguage === "ur" || body.language === "ur" ? "ur" : "en";
    delete payload.language;
    payload.marks = Number(payload.marks || 1);
    payload.estimatedTimeSeconds = Number(payload.estimatedTimeSeconds || 60);
    payload.negativeMarks = Number(payload.negativeMarks || 0);

    // Cognitive level: stored as one of the three words, or not at all.
    delete payload.cognitiveLevel;
    if (body.cognitiveLevel !== undefined && body.cognitiveLevel !== null && String(body.cognitiveLevel).trim() !== "") {
        const level = parseLevel(body.cognitiveLevel);
        if (!level) throw new Error(LEVEL_HELP);
        payload.cognitiveLevel = level;
    }

    payload.contentType = body.contentType || "mcq";
    if (payload.contentType === "mcq") {
        // MCQs are ready for the test builder after saving; only published tests are visible to students.
        payload.status = "published";
        payload.examYear = undefined;
        payload.examSession = undefined;
    }
    if (!payload.examYear && payload.contentType !== "mcq") payload.examYear = undefined;
    if (!payload.examSession) payload.examSession = undefined;
    if (payload.contentType !== "mcq") {
        payload.imageUrls = [];
        payload.imageAlt = "";
        payload.status = "published";
        payload.options = [];
        payload.correctOption = undefined;
        payload.type = "standard_mcq";
        payload.scenario = undefined;
    }
    return payload;
};

const applyQuestionScope = async (payload) => {
    if (!payload.chapter && !payload.topic) {
        if (payload.contentType !== "mcq") throw new Error("Choose a chapter and topic for written questions.");
        return;
    }
    if (payload.contentType !== "mcq" && !payload.topic) throw new Error("Choose a topic for written questions.");
    const { filter } = await require("../services/scopeTest").resolveScope(payload.chapter, payload.topic);
    Object.assign(payload, filter);
    if (payload.type === "scenario_mcq") {
        const scenario = isObjectId(payload.scenario) ? await QuestionScenario.findById(payload.scenario).lean() : null;
        if (!scenario) throw new Error("Select an existing scenario or create a new one.");
        for (const key of ["subject", "chapter", "topic"]) {
            if (scenario[key] && String(scenario[key]) !== String(payload[key])) throw new Error("The scenario must match the selected subject, chapter and topic.");
        }
    }
};

const getQuestionValidationMessage = (error) => {
    if (error?.name === "ValidationError") {
        return Object.values(error.errors).map((item) => item.message).join(" ");
    }

    if (error?.name === "CastError") {
        return `Invalid value for ${error.path}. Please select it again.`;
    }

    return error?.message || "Unable to save question.";
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || "").trim());

const normalizeName = (value) => String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\b(board|class|grade|group|chapter|ch|subject|topic)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const getNameVariants = (value) => {
    const cleaned = String(value || "").trim();
    const normalized = normalizeName(cleaned);
    const variants = new Set([cleaned, normalized]);
    const numberMatch = normalized.match(/\d+/);
    if (numberMatch) {
        variants.add(numberMatch[0]);
        variants.add(`class ${numberMatch[0]}`);
        variants.add(`grade ${numberMatch[0]}`);
    }
    if (normalized) {
        variants.add(`${normalized} board`);
        variants.add(`${normalized} group`);
    }
    return [...variants].filter(Boolean);
};

const findByIdOrName = async (Model, value, extraFilter = {}) => {
    const cleaned = String(value || "").trim();
    if (!cleaned) return null;
    if (isObjectId(cleaned)) return Model.findById(cleaned).select("_id").lean();

    const directMatch = await Model.findOne({
        ...extraFilter,
        name: { $in: getNameVariants(cleaned).map((variant) => new RegExp(`^${escapeRegex(variant)}$`, "i")) },
    }).select("_id").lean();
    if (directMatch) return directMatch;

    const candidates = await Model.find(extraFilter).select("_id name").lean();
    const requestedName = normalizeName(cleaned);
    return candidates.find((candidate) => {
        const candidateName = normalizeName(candidate.name);
        return candidateName === requestedName
            || candidateName.includes(requestedName)
            || requestedName.includes(candidateName);
    }) || null;
};

const resolveImportCurriculum = async (row) => {
    const errors = [];
    const boardDoc = await findByIdOrName(Board, row.board);
    if (!boardDoc) errors.push(`Board "${row.board}" was not found.`);

    const classDoc = await findByIdOrName(ClassModel, row.class);
    if (!classDoc) errors.push(`Class "${row.class}" was not found.`);

    const groupDoc = row.group ? await findByIdOrName(Group, row.group) : null;
    if (row.group && !groupDoc) errors.push(`Group "${row.group}" was not found.`);

    const subjectFilter = {};
    if (boardDoc) subjectFilter.board = boardDoc._id;
    if (classDoc) subjectFilter.class = classDoc._id;
    if (groupDoc) subjectFilter.group = groupDoc._id;
    const subjectDoc = await findByIdOrName(Subject, row.subject, subjectFilter);
    if (!subjectDoc) errors.push(`Subject "${row.subject}" was not found for the selected board/class/group.`);

    const chapterFilter = {};
    if (subjectDoc) chapterFilter.subject = subjectDoc._id;
    const chapterDoc = row.chapter ? await findByIdOrName(Chapter, row.chapter, chapterFilter) : null;
    if (row.chapter && !chapterDoc) errors.push(`Chapter "${row.chapter}" was not found for this subject.`);

    let topicDoc = null;
    if (row.topic) {
        if (isObjectId(row.topic)) {
            topicDoc = await Topic.findById(row.topic).select("_id").lean();
        } else {
            const topicFilter = {};
            if (chapterDoc) topicFilter.chapterId = chapterDoc._id;
            if (subjectDoc) topicFilter.subjectId = subjectDoc._id;
            topicDoc = await findByIdOrName(Topic, row.topic, topicFilter);
        }
        if (!topicDoc) errors.push(`Topic "${row.topic}" was not found for this chapter.`);
    }

    return {
        errors,
        values: {
            board: boardDoc?._id,
            class: classDoc?._id,
            group: groupDoc?._id,
            subject: subjectDoc?._id,
            chapter: chapterDoc?._id,
            topic: topicDoc?._id,
        },
    };
};

const getImportContextValues = async (context = {}) => {
    const errors = [];
    const values = {
        board: context.board,
        class: context.class,
        group: context.group,
        subject: context.subject,
        chapter: context.chapter,
        topic: context.topic || undefined,
    };

    if (!isObjectId(values.board)) errors.push("Select a valid board before uploading.");
    if (!isObjectId(values.class)) errors.push("Select a valid class before uploading.");
    if (!isObjectId(values.group)) errors.push("Select a valid group before uploading.");
    if (!isObjectId(values.subject)) errors.push("Select a valid subject before uploading.");
    if (!isObjectId(values.chapter)) errors.push("Select a valid chapter before uploading.");
    if (values.topic && !isObjectId(values.topic)) errors.push("Select a valid topic or leave topic empty.");

    if (!errors.length) {
        const [boardDoc, classDoc, groupDoc, subjectDoc, chapterDoc, topicDoc] = await Promise.all([
            Board.findById(values.board).select("_id").lean(),
            ClassModel.findById(values.class).select("_id").lean(),
            Group.findById(values.group).select("_id").lean(),
            Subject.findOne({ _id: values.subject, board: values.board, class: values.class, group: values.group }).select("_id").lean(),
            Chapter.findOne({ _id: values.chapter, subject: values.subject }).select("_id").lean(),
            values.topic ? Topic.findOne({ _id: values.topic, chapterId: values.chapter }).select("_id").lean() : null,
        ]);
        if (!boardDoc) errors.push("Selected board was not found.");
        if (!classDoc) errors.push("Selected class was not found.");
        if (!groupDoc) errors.push("Selected group was not found.");
        if (!subjectDoc) errors.push("Selected subject does not match the selected board/class/group.");
        if (!chapterDoc) errors.push("Selected chapter does not match the selected subject.");
        if (values.topic && !topicDoc) errors.push("Selected topic does not match the selected chapter.");
    }

    return { errors, values };
};

// The scenario (passage) of a scenario MCQ row: one record per title and text, shared by all its questions.
const upsertScenario = async (row, adminId, values) => {
    const scenarioTitle = String(row.scenarioTitle).trim();
    const scenarioText = String(row.scenarioText).trim();
    const scenarioDoc = await QuestionScenario.findOneAndUpdate({
        title: scenarioTitle,
        scenarioText,
        contentLanguage: row.language === "ur" ? "ur" : "en",
        subject: values.subject,
        chapter: values.chapter,
        topic: values.topic,
    }, {
        title: scenarioTitle,
        scenarioText,
        contentLanguage: row.language === "ur" ? "ur" : "en",
        subject: values.subject,
        chapter: values.chapter,
        topic: values.topic,
        difficulty: row.difficulty || "medium",
        tags: parseTags(row.tags),
        createdBy: adminId,
    }, { returnDocument: "after", upsert: true, setDefaultsOnInsert: true });
    return scenarioDoc._id;
};

const buildQuestionFromImportRow = async (row, adminId, contextValues) => {
    const resolved = contextValues ? { errors: [], values: contextValues } : await resolveImportCurriculum(row);
    const { errors, values } = resolved;
    if (errors.length) {
        const error = new Error(errors.join(" "));
        error.name = "ImportReferenceError";
        throw error;
    }

    let scenario = row.scenario || undefined;
    if (row.type === "scenario_mcq" && !scenario && row.scenarioTitle && row.scenarioText) scenario = await upsertScenario(row, adminId, values);

    return cleanQuestionPayload({
        contentType: row.contentType || "mcq",
        examYear: row.examYear,
        examSession: row.examSession,
        isImportant: row.isImportant,
        cognitiveLevel: row.cognitiveLevel,
        type: row.type || "standard_mcq",
        questionText: row.questionText,
        contentLanguage: row.language === "ur" ? "ur" : "en",
        options: [
            { key: "A", text: row.optionA },
            { key: "B", text: row.optionB },
            { key: "C", text: row.optionC || "" },
            { key: "D", text: row.optionD || "" },
        ],
        correctOption: row.correctOption,
        explanation: row.explanation || "",
        difficulty: row.difficulty || "medium",
        marks: row.marks || 1,
        estimatedTimeSeconds: row.estimatedTimeSeconds || 60,
            board: values.board,
            class: values.class,
            group: values.group,
            subject: values.subject,
            chapter: values.chapter,
            topic: values.topic,
        scenario,
        tags: row.tags,
        status: "published",
    }, adminId);
};

const getQuestions = async (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const filter = await publishedQuestionFilter(req.query);

    const [questions, total] = await Promise.all([
        Question.find(filter)
            .select("+cognitiveLevel")
            .populate("subject chapter topic scenario", "name title")
            .sort(QUESTION_SORTS[req.query.sort] || QUESTION_SORTS.oldest)
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        Question.countDocuments(filter),
    ]);

    res.json({ success: true, questions, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
};

const getPublicTopicQuestions = async (req, res) => {
    try {
        const { resolveScope } = require("../services/scopeTest");
        const { filter, topic, chapter } = await resolveScope(undefined, req.query.topic);
        const contentType = req.query.contentType || "long_question";
        if (!["long_question", "short_question"].includes(contentType)) return res.status(400).json({ message: "Choose long or short questions." });
        const questions = await Question.find({ ...filter, status: "published", contentType })
            .sort({ examYear: -1, _id: 1 })
            .select("questionText contentLanguage contentType isImportant")
            .lean();
        res.json({ success: true, questions, topic: { name: topic.name, chapter: chapter._id } });
    } catch (error) {
        res.status(error.status || 500).json({ message: error.status ? error.message : "Unable to load questions." });
    }
};

const createQuestion = async (req, res) => {
    try {
        const payload = cleanQuestionPayload(req.body, req.admin?._id);
        await applyQuestionScope(payload);
        if (!payload.cognitiveLevel) return res.status(400).json({ success: false, message: `Choose the cognitive level. ${LEVEL_HELP}` });

        if (payload.contentType === "mcq" && payload.options.length < 2) {
            return res.status(400).json({ success: false, message: "At least two answer options are required." });
        }

        const optionKeys = new Set((payload.options || []).map((option) => option.key));
        if (payload.contentType === "mcq" && !optionKeys.has(payload.correctOption)) {
            return res.status(400).json({ success: false, message: "Correct answer must match one of the filled option keys." });
        }

        if (payload.type === "scenario_mcq" && !payload.scenario) {
            return res.status(400).json({ success: false, message: "Scenario-based MCQs require selecting or creating a scenario." });
        }

        const question = await Question.create(payload);
        res.status(201).json({ success: true, question });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) });
    }
};

const updateQuestion = async (req, res) => {
    let payload;
    try {
        payload = cleanQuestionPayload(req.body, req.admin?._id);
        await applyQuestionScope(payload);
        if (!payload.cognitiveLevel) return res.status(400).json({ success: false, message: `Choose the cognitive level. ${LEVEL_HELP}` });
    } catch (error) {
        return res.status(error.status === 404 ? 404 : 400).json({ success: false, message: getQuestionValidationMessage(error) });
    }
    delete payload.createdBy;

    const question = await Question.findById(req.params.id);
    if (question) { question.set(payload); await question.save(); }

    if (!question) return res.status(404).json({ success: false, message: "Question not found." });
    res.json({ success: true, question });
};

const archiveQuestions = async (questionIds) => {
    const ids = [...new Set(questionIds.map(String))].filter((id) => mongoose.isValidObjectId(id));
    if (!ids.length) return { archivedCount: 0, removedFromTests: 0 };

    const assessments = await Assessment.find({ "questions.question": { $in: ids }, status: { $ne: "archived" } })
        .select("questions totalMarks passingMarks status")
        .lean();
    if (assessments.length) {
        await Assessment.bulkWrite(assessments.map((assessment) => {
            const idSet = new Set(ids);
            const questions = assessment.questions.filter((item) => !idSet.has(String(item.question)));
            const totalMarks = questions.reduce((sum, item) => sum + Number(item.marks || 0), 0);
            return {
                updateOne: {
                    filter: { _id: assessment._id },
                    update: { $set: {
                        questions,
                        totalMarks,
                        passingMarks: Math.min(Number(assessment.passingMarks || 0), totalMarks),
                        ...(questions.length ? {} : { status: "archived" }),
                    } },
                },
            };
        }));
    }

    const result = await Question.updateMany(
        { _id: { $in: ids }, status: { $ne: "archived" } },
        { status: "archived" }
    );
    return { archivedCount: result.modifiedCount, removedFromTests: assessments.length };
};

const deleteQuestion = async (req, res) => {
    const question = await Question.findOne({ _id: req.params.id, status: { $ne: "archived" } }).select("_id").lean();
    if (!question) return res.status(404).json({ success: false, message: "Question not found." });
    const result = await archiveQuestions([question._id]);
    res.json({ success: true, question, ...result });
};

const bulkDeleteQuestions = async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    const allMatching = req.body.allMatching === true;
    let questionIds = ids;

    if (allMatching) {
        const filters = req.body.filters || {};
        const scopeKeys = ["board", "class", "group", "subject", "chapter", "topic"];
        if (!scopeKeys.some((key) => filters[key])) {
            return res.status(400).json({ success: false, message: "Select a board, class, group, subject, chapter or topic before deleting all matching questions." });
        }
        const filter = await publishedQuestionFilter(filters);
        questionIds = (await Question.find(filter).select("_id").lean()).map((question) => question._id);
    }

    if (!questionIds.length || questionIds.length > 5000) {
        return res.status(400).json({ success: false, message: questionIds.length > 5000 ? "Narrow the filters before deleting more than 5,000 questions." : "Select at least one question." });
    }

    const result = await archiveQuestions(questionIds);
    res.json({ success: true, ...result });
};

const updateQuestionImportance = async (req, res) => {
    if (typeof req.body.isImportant !== "boolean") return res.status(400).json({ message: "Important must be true or false." });
    const question = await Question.findOneAndUpdate(
        { _id: req.params.id, status: { $ne: "archived" }, contentType: { $in: ["short_question", "long_question"] } },
        { $set: { isImportant: req.body.isImportant, updatedBy: req.admin?._id } },
        { returnDocument: "after", runValidators: true }
    ).select("isImportant").lean();
    if (!question) return res.status(404).json({ message: "Written question not found." });
    res.json({ success: true, question });
};

const updateQuestionStatus = async (req, res) => {
    const status = String(req.body.status || "").trim();
    if (!["draft", "published"].includes(status)) {
        return res.status(400).json({ success: false, message: "Choose draft or ready for tests." });
    }

    const question = await Question.findOneAndUpdate(
        { _id: req.params.id, status: { $ne: "archived" } },
        { status, updatedBy: req.admin?._id },
        { returnDocument: "after", runValidators: true }
    ).populate("subject chapter topic scenario", "name title");

    if (!question) return res.status(404).json({ success: false, message: "Question not found." });
    res.json({ success: true, question });
};

const getScenarios = async (req, res) => {
    const scenarios = await QuestionScenario.find(buildQuestionFilter(req.query))
        .sort({ createdAt: -1 })
        .lean();
    res.json({ success: true, scenarios });
};

const createScenario = async (req, res) => {
    try {
        const payload = {
            ...req.body,
            tags: parseTags(req.body.tags),
            createdBy: req.admin?._id,
        };

        ["chapter", "topic"].forEach((key) => {
            if (payload[key] === "") delete payload[key];
        });

        const scenario = await QuestionScenario.create(payload);
        res.status(201).json({ success: true, scenario });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) });
    }
};

const updateScenario = async (req, res) => {
    const scenario = await QuestionScenario.findByIdAndUpdate(req.params.id, req.body, {
        returnDocument: "after",
        runValidators: true,
    });
    if (!scenario) return res.status(404).json({ success: false, message: "Scenario not found." });
    res.json({ success: true, scenario });
};

// Moves questions that have no topic (or any questions of one chapter) into a topic of that chapter.
const assignQuestionsToTopic = async (req, res) => {
    try {
        const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))] : [];
        if (!ids.length || ids.length > 500 || ids.some((id) => !isObjectId(id))) return res.status(400).json({ success: false, message: "Choose between 1 and 500 questions." });
        if (!isObjectId(req.body.topic)) return res.status(400).json({ success: false, message: "Choose the topic to move the questions to." });
        const topic = await Topic.findById(req.body.topic).select("chapterId subjectId").lean();
        if (!topic) return res.status(404).json({ success: false, message: "That topic no longer exists." });
        const questions = await Question.find({ _id: { $in: ids }, status: { $ne: "archived" } }).select("chapter scenario").populate("scenario", "topic").lean();
        // Only questions of the topic's own chapter can move to it, and a scenario question stays with its passage's topic.
        const movable = questions.filter((q) => String(q.chapter) === String(topic.chapterId) && (!q.scenario?.topic || String(q.scenario.topic) === String(topic._id)));
        if (movable.length) await Question.updateMany({ _id: { $in: movable.map((q) => q._id) } }, { $set: { topic: topic._id, updatedBy: req.admin?._id } });
        res.json({ success: true, updated: movable.length, skipped: ids.length - movable.length });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) || "Unable to move the questions." });
    }
};

// Sets (or clears, with level "") the cognitive level of the chosen questions, or of everything matching the
// current filters. "Everything matching" needs a syllabus filter and the number the admin saw on screen, so a
// list that changed in the meantime cannot be re-tagged by accident.
const setCognitiveLevel = async (req, res) => {
    try {
        const raw = req.body.level;
        const clearing = raw === "" || raw === null;
        const level = clearing ? "" : parseLevel(raw);
        if (!clearing && !level) return res.status(400).json({ success: false, message: LEVEL_HELP });
        let ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))] : [];
        if (req.body.allMatching === true) {
            const filters = req.body.filters || {};
            if (!["board", "class", "group", "subject", "chapter", "topic"].some((key) => filters[key])) return res.status(400).json({ success: false, message: "Choose a board, class, group, subject, chapter or topic filter first." });
            const filter = await publishedQuestionFilter(filters);
            ids = (await Question.find(filter).select("_id").lean()).map((question) => String(question._id));
            if (Number(req.body.expectedTotal) !== ids.length) return res.status(409).json({ success: false, message: `The list now matches ${ids.length} questions, not ${Number(req.body.expectedTotal) || 0}. Reload the list and try again.` });
        }
        if (!ids.length || ids.length > 5000 || ids.some((id) => !isObjectId(id))) return res.status(400).json({ success: false, message: ids.length > 5000 ? "Narrow the filters first: up to 5,000 questions can be changed at a time." : "Select at least one question." });
        const change = clearing ? { $unset: { cognitiveLevel: "" }, $set: { updatedBy: req.admin?._id } } : { $set: { cognitiveLevel: level, updatedBy: req.admin?._id } };
        const result = await Question.updateMany({ _id: { $in: ids }, status: { $ne: "archived" } }, change);
        res.json({ success: true, updated: result.modifiedCount ?? ids.length, matched: ids.length });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) || "Unable to change the cognitive level." });
    }
};

const importKinds = ["standard_mcq", "scenario_mcq", "short_question", "long_question"];
const normalizeImportRow = (source, kind, defaults = {}) => {
    if (kind && !importKinds.includes(kind)) throw new Error("Choose a valid question type.");
    const row = Object.fromEntries(Object.entries(source).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
    row.contentType = kind ? (["short_question", "long_question"].includes(kind) ? kind : "mcq") : row.contentType || "mcq";
    row.type = row.contentType === "mcq" ? kind || row.type || "standard_mcq" : "standard_mcq";
    row.correctOption = String(row.correctOption || "").toUpperCase();
    // Cognitive level: a blank cell takes the file-wide default (if one was chosen); a wrong word is never defaulted.
    const level = readLevel(row.cognitiveLevel);
    row.cognitiveRaw = String(row.cognitiveLevel ?? "").trim();
    row.cognitiveLevel = level.level || (level.status === "missing" ? defaults.level || "" : "");
    row.cognitiveInvalid = level.status === "invalid";
    row.examSession = String(row.examSession || "").toLowerCase();
    row.language = String(row.language || "en").toLowerCase();
    if (typeof row.isImportant === "string") row.isImportant = row.isImportant.toLowerCase();
    delete row.scenario;
    return row;
};

const validateImportRow = (row, context) => {
    const errors = [];
    if (!String(row.questionText || "").trim()) errors.push("Question text is required.");
    if (!row.cognitiveLevel) errors.push(row.cognitiveInvalid ? `Cognitive level "${row.cognitiveRaw}" is not valid. ${LEVEL_HELP}` : "Cognitive level is required: fill the cognitive_level column, or choose a default level for the whole file.");
    if (!['en', 'ur'].includes(row.language)) errors.push('Language must be en or ur.');
    if (!["mcq", "short_question", "long_question"].includes(row.contentType)) errors.push("Invalid question type.");
    if (row.contentType === "mcq") {
        if (!["standard_mcq", "scenario_mcq"].includes(row.type)) errors.push("Invalid MCQ type.");
        if (!row.optionA || !row.optionB) errors.push("Fill optionA and optionB.");
        if (!["A", "B", "C", "D"].includes(row.correctOption) || !row[`option${row.correctOption}`]) errors.push("Correct answer must match a filled option A, B, C or D.");
        if (row.type === "scenario_mcq" && (!row.scenarioTitle || !row.scenarioText)) errors.push("Fill scenarioTitle and scenarioText on every related question row.");
    } else {
        if (!context?.topic) errors.push("Select a topic for short and long questions.");
        if (row.isImportant !== undefined && row.isImportant !== "" && ![true, false, "true", "false", "yes", "no", 1, 0, "1", "0"].includes(row.isImportant)) errors.push("isImportant must be true or false (or blank).");
        if (row.examYear !== undefined && row.examYear !== "" && (!Number.isInteger(Number(row.examYear)) || Number(row.examYear) < 1900 || Number(row.examYear) > 2100)) errors.push("Exam year must be between 1900 and 2100, or blank.");
        if (row.examSession && !["morning", "evening"].includes(row.examSession)) errors.push("Exam session must be morning, evening, or blank.");
    }
    if (row.difficulty && !["easy", "medium", "hard"].includes(row.difficulty)) errors.push("Invalid difficulty.");
    if (row.marks !== undefined && row.marks !== "" && (!Number.isFinite(Number(row.marks)) || Number(row.marks) < 0)) errors.push("Marks must be a non-negative number.");
    return errors;
};

// Questions already saved in the same chapter or topic, so uploading a file twice adds nothing twice.
const questionKey = text => String(text || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const savedQuestionKeys = async (context, contentType) => {
    if (!isObjectId(context?.chapter)) return new Set();
    const filter = { chapter: context.chapter, status: { $ne: "archived" }, contentType: contentType === "mcq" ? { $nin: ["long_question", "short_question"] } : contentType };
    if (context.topic) filter.topic = context.topic;
    const saved = await Question.find(filter).select("questionText").lean();
    return new Set(saved.map(item => questionKey(item.questionText)));
};
const makeDuplicateCheck = context => {
    const cache = new Map();
    return async row => {
        if (!cache.has(row.contentType)) cache.set(row.contentType, await savedQuestionKeys(context, row.contentType));
        return cache.get(row.contentType);
    };
};

// The file-wide default level (optional): "" means none.
const requestDefaultLevel = (body) => {
    const raw = String(body?.defaultLevel ?? "").trim();
    if (!raw) return "";
    const level = parseLevel(raw);
    if (!level) throw new Error(LEVEL_HELP);
    return level;
};

const importPreview = async (req, res) => {
    try {
        const defaults = { level: requestDefaultLevel(req.body) };
        let rows = Array.isArray(req.body.rows) ? req.body.rows : [];
        const importContext = typeof req.body.context === "string" ? JSON.parse(req.body.context || "{}") : req.body.context;
        const { errors: contextErrors } = await getImportContextValues(importContext);
        if (contextErrors.length) return res.status(400).json({ success: false, message: contextErrors.join(" ") });

        if (req.file?.buffer) {
            const sheetData = await readSheet(req.file.buffer);
            rows = rowsFromSheetData(sheetData);
        }

        if (!rows.length) return res.status(400).json({ success: false, message: "Add at least one question below the Excel column headings." });

        const seen = new Set();
        const preview = [];
        const savedFor = makeDuplicateCheck(importContext);

        for (const [index, source] of rows.entries()) {
            const row = normalizeImportRow(source, req.body.kind, defaults);
            const errors = validateImportRow(row, importContext);
            const normalized = questionKey(row.questionText);
            if (normalized && seen.has(normalized)) errors.push("Duplicate question in uploaded file.");
            else if (normalized && !errors.length && (await savedFor(row)).has(normalized)) errors.push("Already in the question bank for this topic.");
            seen.add(normalized);

            preview.push({ rowNumber: index + 1, row, status: errors.length ? "invalid" : "valid", errors });
        }

        res.json({
            success: true,
            preview,
            summary: {
                total: preview.length,
                valid: preview.filter((item) => item.status === "valid").length,
                invalid: preview.filter((item) => item.status === "invalid").length,
            },
        });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) || "Unable to preview Excel file." });
    }
};

const importCommit = async (req, res) => {
    try {
        const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
        const { errors: contextErrors, values: contextValues } = await getImportContextValues(req.body.context || {});
        if (contextErrors.length) return res.status(400).json({ success: false, message: contextErrors.join(" ") });
        if (rows.length > 500) return res.status(400).json({ success: false, message: "Send at most 500 rows at a time." });
        const defaults = { level: requestDefaultLevel(req.body) };
        const created = [];
        const failed = [];
        const savedFor = makeDuplicateCheck(contextValues);

        for (const [index, source] of rows.entries()) {
            try {
                const row = normalizeImportRow(source, req.body.kind, defaults);
                const errors = validateImportRow(row, contextValues);
                if (errors.length) throw new Error(errors.join(" "));
                const saved = await savedFor(row);
                const key = questionKey(row.questionText);
                if (saved.has(key)) throw new Error("Already in the question bank for this topic.");
                saved.add(key);
                const payload = await buildQuestionFromImportRow(row, req.admin?._id, contextValues);
                const question = await Question.create(payload);
                created.push(question);
            } catch (error) {
                failed.push({ rowNumber: index + 1, message: getQuestionValidationMessage(error) });
            }
        }

        res.json({ success: true, imported: created.length, failed: failed.length, errors: failed });
    } catch (error) {
        res.status(400).json({ success: false, message: getQuestionValidationMessage(error) || "Unable to import questions." });
    }
};

const downloadImportTemplate = async (req, res) => {
    const kind = req.query?.kind || "standard_mcq";
    if (!importKinds.includes(kind)) return res.status(400).json({ message: "Choose a valid question type." });
    const file = await require("../services/masterImport").template("single", { kind });
    res.setHeader("Content-Disposition", `attachment; filename=${file.name}`);
    res.setHeader("Content-Type", file.type);
    res.send(file.buffer);
};

module.exports = {
    rowsFromSheetData,
    cleanQuestionPayload,
    normalizeImportRow,
    validateImportRow,
    requestDefaultLevel,
    buildQuestionFromImportRow,
    getImportContextValues,
    upsertScenario,
    getQuestionValidationMessage,
    questionKey,
    getPublicTopicQuestions,
    getQuestions,
    assignQuestionsToTopic,
    setCognitiveLevel,
    createQuestion,
    updateQuestion,
    updateQuestionStatus,
    updateQuestionImportance,
    deleteQuestion,
    bulkDeleteQuestions,
    getScenarios,
    createScenario,
    updateScenario,
    importPreview,
    importCommit,
    downloadImportTemplate,
};
