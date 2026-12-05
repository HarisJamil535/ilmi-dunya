const master = require("../services/masterImport");

const send = (res, error, next) => (error.status ? res.status(error.status).json({ success: false, message: error.message }) : next(error));

// GET ?format=workbook (one Excel file with a tab per kind) or zip (separate Excel files).
exports.template = async (req, res, next) => {
    try {
        const file = await master.template(req.query.format === "zip" ? "zip" : "workbook");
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
