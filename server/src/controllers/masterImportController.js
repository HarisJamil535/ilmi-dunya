const master = require("../services/masterImport");

const send = (res, error, next) => (error.status ? res.status(error.status).json({ success: false, message: error.message }) : next(error));

// GET ?format=workbook (one Excel file with a tab per kind), zip (a file per kind) or topicfiles (a file per topic and kind,
// pre-filled from the chapter given in ?chapter=).
exports.template = async (req, res, next) => {
    try {
        const format = ["zip", "topicfiles"].includes(req.query.format) ? req.query.format : "workbook";
        let topics = [];
        if (format === "topicfiles" && require("mongoose").isValidObjectId(req.query.chapter)) {
            topics = await require("../models/Topic").find({ chapter: req.query.chapter }).select("topicNumber name").lean();
            const part = (n) => String(n || "").split(".").map((x) => parseInt(x, 10) || 0);
            topics.sort((a, b) => { const A = part(a.topicNumber), B = part(b.topicNumber); for (let i = 0; i < Math.max(A.length, B.length); i++) if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0); return 0; });
        }
        const file = await master.template(format, { topics });
        res.set({ "Content-Type": file.type, "Content-Disposition": `attachment; filename=${file.name}` }).send(file.buffer);
    } catch (error) { send(res, error, next); }
};

// POST files + context ({ board, class, group, subject, chapter }); save=1 saves, otherwise it is only checked.
exports.importPack = async (req, res, next) => {
    try {
        const files = (req.files || []).filter((file) => file?.buffer);
        if (!files.length) throw Object.assign(new Error("Choose an Excel file (.xlsx) or a ZIP of Excel files."), { status: 400 });
        let context;
        try { context = typeof req.body.context === "string" ? JSON.parse(req.body.context || "{}") : req.body.context || {}; } catch { throw Object.assign(new Error("Select the chapter first."), { status: 400 }); }
        const save = ["1", "true"].includes(String(req.body.save || ""));
        let defaultLevel = "";
        try { defaultLevel = require("../controllers/questionBankController").requestDefaultLevel(req.body); } catch (error) { throw Object.assign(new Error(error.message), { status: 400 }); }
        res.json({ success: true, ...(await master.run(files, context, { save, adminId: req.admin?._id, defaultLevel })) });
    } catch (error) { send(res, error, next); }
};
