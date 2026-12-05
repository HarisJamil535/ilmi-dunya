// FBISE cognitive levels. Every question can carry one; it is an ADMIN-ONLY label.
// Students must never see it: the Question model hides the field unless a query asks for it with
// "+cognitiveLevel", and tests/cognitiveLevel.test.js keeps the list of places allowed to ask.
const LEVELS = ["knowledge", "understanding", "application"];
const LABELS = { knowledge: "Knowledge", understanding: "Understanding", application: "Application" };

// "Knowledge", " APPLICATION ", "understanding" -> the stored value; anything else -> "".
function parseLevel(value) {
    const text = String(value ?? "").normalize("NFKC").replace(/[\s_-]+/g, " ").trim().toLowerCase();
    return LEVELS.includes(text) ? text : "";
}
// A blank cell is "missing"; a filled cell that is not one of the three words is "invalid".
function readLevel(value) {
    const text = String(value ?? "").trim();
    if (!text) return { level: "", status: "missing" };
    const level = parseLevel(text);
    return level ? { level, status: "ok" } : { level: "", status: "invalid" };
}
const LEVEL_HELP = "Cognitive level must be Knowledge, Understanding or Application.";

module.exports = { LEVELS, LABELS, parseLevel, readLevel, LEVEL_HELP };
