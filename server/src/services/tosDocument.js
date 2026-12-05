// Table of Specifications (ToS) of a question paper, in the FBISE layout:
//   columns = content areas (the paper's chapters, with the topics its questions come from),
//   rows    = cognitive levels (K Knowledge, U Understanding, A Application),
//   cells   = the printed question numbers per section ("A: 1, 2", "B: iv (f)"), then total marks and percentages.
// It is a teacher's document (admin only): it shows the cognitive level, which students never see.
// Question numbers are taken from the printed paper itself (engine.buildPaper), so they match every version.
const PDFDocument = require("pdfkit");
const fs = require("node:fs");
const path = require("node:path");
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, VerticalAlign, BorderStyle, PageOrientation, TextDirection, HeightRule } = require("docx");
const { LEVELS, LABELS } = require("./cognitive");

const SHORT = { knowledge: "K", understanding: "U", application: "A", untagged: "–" };
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const fmt = (value) => String(round(value, 1)).replace(/\.0$/, "");
const pct = (value, total) => (total > 0 ? `${fmt(value / total * 100)}%` : "0%");

// "Section A" -> "A"; otherwise A, B, C by position (Q1, Q2... would clash with the K/U/A row names less, but the
// FBISE ToS uses section letters).
const sectionLetter = (section, index) => /\b([A-Z])$/.exec(String(section.name || "").trim())?.[1] || String.fromCharCode(65 + index);

// 1.1, 1.2, 1.3, 1.5 -> "1.1–1.3, 1.5"
function topicRange(numbers) {
    const parts = [...new Set(numbers.filter(Boolean).map(String))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const out = [];
    let start = null, prev = null;
    const next = (a, b) => { const x = a.split("."), y = b.split("."); return x.length === y.length && x.slice(0, -1).join(".") === y.slice(0, -1).join(".") && Number(y.at(-1)) === Number(x.at(-1)) + 1; };
    for (const value of parts) {
        if (prev && next(prev, value)) { prev = value; continue; }
        if (start) out.push(start === prev ? start : `${start}–${prev}`);
        start = prev = value;
    }
    if (start) out.push(start === prev ? start : `${start}–${prev}`);
    return out.join(", ");
}

/**
 * paper:     one built version (engine.buildPaper) — its sections, items, numbers and labels.
 * questions: Map id -> { cognitiveLevel, chapter, topic } (bank questions, and the teacher's own).
 * chapters:  the paper's chapters [{ _id, name, chapterNumber }] in scope; topics: [{ _id, topicNumber }].
 */
function buildTos({ paper, config, questions, chapters, topics = [], title = "" }) {
    const topicNumber = new Map(topics.map((topic) => [String(topic._id), topic.topicNumber]));
    const order = [...chapters].sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));
    const columns = order.map((chapter) => ({ key: String(chapter._id), number: chapter.chapterNumber, name: chapter.name, topics: [] }));
    const byKey = new Map(columns.map((column) => [column.key, column]));
    const entries = [];
    let position = 0;
    paper.sections.forEach((section, index) => {
        const letter = sectionLetter(section, index);
        const add = (id, label, suffix, marks) => {
            const q = questions.get(String(id)) || {};
            let key = q.chapter ? String(q.chapter) : "own";
            if (!byKey.has(key)) {
                // A chapter outside the paper's scope (moved since) or the teacher's own question.
                const column = key === "own" ? { key, number: null, name: "Teacher's own questions", topics: [] } : { key, number: null, name: "Other chapter", topics: [] };
                columns.push(column); byKey.set(key, column);
            }
            if (q.topic && topicNumber.has(String(q.topic))) byKey.get(key).topics.push(topicNumber.get(String(q.topic)));
            entries.push({ level: LEVELS.includes(q.cognitiveLevel) ? q.cognitiveLevel : "untagged", key, letter, label, suffix, marks, position: position++ });
        };
        // A written section is worth "attempt x marks each", shared evenly over the questions actually printed (a
        // teacher may have added one), and an OR question's marks are shared between its two choices.
        const printed = (section.items || []).filter(item => item.type === "written").length;
        for (const item of section.items || []) {
            if (item.type === "mcq") add(item.id, String(item.no), "", Number(section.marksEach) || 0);
            else if (item.type === "written") {
                const alternatives = item.alternatives || [];
                const share = (Number(section.marksEach) || 0) * Math.min(Number(section.attempt) || 0, printed) / Math.max(1, printed) / Math.max(1, alternatives.length);
                alternatives.forEach((alternative, i) => add(alternative.id, item.label, alternatives.length > 1 ? (i === 0 ? "f" : "s") : "", share));
            }
        }
    });
    const levels = [...LEVELS, ...(entries.some((entry) => entry.level === "untagged") ? ["untagged"] : [])];
    const total = entries.reduce((sum, entry) => sum + entry.marks, 0);
    const cellOf = (level, key) => {
        const list = entries.filter((entry) => entry.level === level && entry.key === key).sort((a, b) => a.position - b.position);
        const letters = [...new Set(list.map((entry) => entry.letter))];
        return letters.map((letter) => `${letter}: ${list.filter((entry) => entry.letter === letter).map((entry) => (entry.suffix ? `${entry.label} (${entry.suffix})` : entry.label)).join(", ")}`);
    };
    const rows = levels.map((level) => {
        const marks = entries.filter((entry) => entry.level === level).reduce((sum, entry) => sum + entry.marks, 0);
        return { level, short: SHORT[level], label: level === "untagged" ? "Not tagged" : LABELS[level], cells: columns.map((column) => cellOf(level, column.key)), marks: fmt(marks), percent: pct(marks, total), rawMarks: marks };
    });
    const columnMarks = columns.map((column) => entries.filter((entry) => entry.key === column.key).reduce((sum, entry) => sum + entry.marks, 0));
    for (const column of columns) column.topics = topicRange(column.topics);
    const header = config?.header || paper.header || {};
    const sectionsUsed = paper.sections.map((section, index) => `${sectionLetter(section, index)} = ${section.name}${section.heading ? ` (${section.heading})` : ""}`);
    return {
        title: `Table of Specifications (ToS) ${[header.examName || title, header.subjectTitle, header.className ? `Class ${header.className}` : ""].filter(Boolean).join(" ")}`.trim(),
        subtitle: [header.schoolName, `Total marks ${fmt(total)}`, paper.versionCount > 1 ? `Version ${paper.version}` : ""].filter(Boolean).join(" · "),
        columns: columns.map((column) => ({ ...column, heading: column.number ? `Chapter ${column.number}` : column.name === "Teacher's own questions" ? "Own" : "Other", })),
        rows,
        totals: { marks: columnMarks.map(fmt), percents: columnMarks.map((marks) => pct(marks, total)), all: fmt(total), paperMarks: fmt(paper.totalMarks ?? total) },
        legend: [
            `${sectionsUsed.join("; ")}.`,
            "Numbers are the question numbers as printed on the paper. (f) = first choice and (s) = second choice of an OR question; their marks are shared between the two choices.",
            "K = Knowledge (recall), U = Understanding (explain, compare), A = Application (solve, use in a new situation).",
        ],
        hasUntagged: levels.includes("untagged"),
    };
}

// ---------- Word ----------
const LINE = { style: BorderStyle.SINGLE, size: 6, color: "000000" };
const BORDERS = { top: LINE, bottom: LINE, left: LINE, right: LINE };
const FONT = "Calibri";
const run = (text, extra = {}) => new TextRun({ text, font: FONT, size: 18, ...extra });
const para = (children, extra = {}) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children, ...extra });
const lines = (list, extra) => (list.length ? list : ["…"]).map((text) => para([run(text, extra)]));

async function renderTosDocx(data) {
    const PAGE = { w: 16838, h: 11906 }; // A4 landscape (twips)
    const margin = 560;
    const width = PAGE.w - margin * 2;
    const first = 1500, tail = 820;
    const each = Math.floor((width - first - tail * 2) / Math.max(1, data.columns.length));
    const widths = [first, ...data.columns.map(() => each), tail, tail];
    const cell = (children, w, extra = {}) => new TableCell({ children, width: { size: w, type: WidthType.DXA }, borders: BORDERS, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 60, right: 60 }, ...extra });
    const vertical = (text, w, extra = {}) => cell([para([run(text, { bold: true, size: 17 })])], w, { textDirection: TextDirection.BOTTOM_TO_TOP_LEFT_TO_RIGHT, ...extra });
    const rows = [
        new TableRow({ tableHeader: true, children: [
            cell([para([run("Content / Chapters", { bold: true })], { alignment: AlignmentType.LEFT })], first),
            ...data.columns.map((column, i) => cell([para([run(column.heading, { bold: true })]), para([run(column.name, { size: 16 })])], widths[i + 1])),
            vertical("Total Marks", tail, { rowSpan: 2 }), vertical("Percentage", tail, { rowSpan: 2 }),
        ] }),
        new TableRow({ tableHeader: true, height: { value: 1500, rule: HeightRule.ATLEAST }, children: [
            cell([para([run("Assessment Objectives (topics)", { bold: true, size: 16 })], { alignment: AlignmentType.LEFT })], first),
            ...data.columns.map((column, i) => vertical(column.topics ? `Topics ${column.topics}` : "–", widths[i + 1])),
        ] }),
        ...data.rows.map((row) => new TableRow({ cantSplit: true, children: [
            cell([para([run(row.short, { bold: true })]), para([run(row.label, { bold: true })])], first),
            ...row.cells.map((lineList, i) => cell(lines(lineList, { size: 17 }), widths[i + 1])),
            cell([para([run(row.marks)])], tail), cell([para([run(row.percent)])], tail),
        ] })),
        new TableRow({ children: [cell([para([run("Total Marks", { bold: true })])], first), ...data.totals.marks.map((marks, i) => cell([para([run(marks)])], widths[i + 1])), cell([para([run(data.totals.all, { bold: true })])], tail), cell([para([])], tail)] }),
        new TableRow({ children: [cell([para([run("Total Percentages", { bold: true })])], first), ...data.totals.percents.map((value, i) => cell([para([run(value)])], widths[i + 1])), cell([para([])], tail), cell([para([run("100%", { bold: true })])], tail)] }),
    ];
    const doc = new Document({
        creator: "IlmiDunya", title: data.title,
        sections: [{
            properties: { page: { size: { width: PAGE.h, height: PAGE.w, orientation: PageOrientation.LANDSCAPE }, margin: { top: margin, bottom: margin, left: margin, right: margin } } },
            children: [
                para([run(data.title, { bold: true, size: 28 })], { spacing: { after: 60 } }),
                ...(data.subtitle ? [para([run(data.subtitle, { size: 18, color: "475569" })], { spacing: { after: 160 } })] : []),
                new Table({ width: { size: width, type: WidthType.DXA }, columnWidths: widths, rows, layout: "fixed" }),
                ...data.legend.map((text, i) => new Paragraph({ spacing: { before: i ? 20 : 140, after: 0 }, children: [run(text, { size: 16, color: "334155" })] })),
            ],
        }],
    });
    return Packer.toBuffer(doc);
}

// ---------- PDF ----------
const FONT_DIR = path.join(__dirname, "..", "..", "assets", "fonts");
function renderTosPdf(data) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 28, info: { Title: data.title, Creator: "IlmiDunya" } });
        const chunks = [];
        doc.on("data", (chunk) => chunks.push(chunk)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
        doc.registerFont("R", fs.readFileSync(path.join(FONT_DIR, "LiberationSans-Regular.ttf")));
        doc.registerFont("B", fs.readFileSync(path.join(FONT_DIR, "LiberationSans-Bold.ttf")));
        const left = doc.page.margins.left, top = doc.page.margins.top;
        const width = doc.page.width - left - doc.page.margins.right;
        const n = Math.max(1, data.columns.length);
        const size = n > 12 ? 6.5 : n > 9 ? 7.5 : 8.5;
        const first = 78, tail = 40;
        const each = (width - first - tail * 2) / n;
        const xs = [left, left + first, ...data.columns.map((_, i) => left + first + each * (i + 1))];
        xs.push(xs.at(-1) + tail, xs.at(-1) + tail * 2);
        const pad = 3;
        doc.font("B").fontSize(14).text(data.title, left, top, { width, align: "center" });
        if (data.subtitle) doc.font("R").fontSize(9).fillColor("#475569").text(data.subtitle, { width, align: "center" }).fillColor("#000");
        let y = doc.y + 8;
        const textHeight = (text, w, font = "R", fontSize = size) => doc.font(font).fontSize(fontSize).heightOfString(text, { width: w - pad * 2, align: "center" });
        const box = (x1, x2, y1, h) => doc.lineWidth(0.6).rect(x1, y1, x2 - x1, h).stroke();
        const center = (text, x1, x2, y1, h, font = "R", fontSize = size) => { const th = textHeight(text, x2 - x1, font, fontSize); doc.font(font).fontSize(fontSize).text(text, x1 + pad, y1 + Math.max(pad, (h - th) / 2), { width: x2 - x1 - pad * 2, align: "center" }); };
        const vertical = (text, x1, x2, y1, h, font = "B") => {
            doc.save(); doc.font(font).fontSize(size);
            const cx = (x1 + x2) / 2, cy = y1 + h / 2;
            doc.rotate(-90, { origin: [cx, cy] });
            doc.text(text, cx - h / 2 + pad, cy - size * 0.6, { width: h - pad * 2, align: "center", lineBreak: false, ellipsis: true });
            doc.restore();
        };
        // Header row 1: chapters
        const h1 = Math.max(26, ...data.columns.map((column, i) => textHeight(`${column.heading}\n${column.name}`, xs[i + 2] - xs[i + 1], "B") + pad * 2));
        // Header row 2: topics, written sideways
        const h2 = Math.max(70, Math.min(130, ...[60], ...data.columns.map((column) => doc.font("B").fontSize(size).widthOfString(column.topics ? `Topics ${column.topics}` : "–") + pad * 4)));
        box(xs[0], xs[1], y, h1); center("Content / Chapters", xs[0], xs[1], y, h1, "B");
        data.columns.forEach((column, i) => { box(xs[i + 1], xs[i + 2], y, h1); doc.font("B").fontSize(size); center(`${column.heading}\n${column.name}`, xs[i + 1], xs[i + 2], y, h1, "B"); });
        box(xs.at(-3), xs.at(-2), y, h1 + h2); vertical("Total Marks", xs.at(-3), xs.at(-2), y, h1 + h2);
        box(xs.at(-2), xs.at(-1), y, h1 + h2); vertical("Percentage", xs.at(-2), xs.at(-1), y, h1 + h2);
        y += h1;
        box(xs[0], xs[1], y, h2); center("Assessment\nObjectives\n(topics)", xs[0], xs[1], y, h2, "B");
        data.columns.forEach((column, i) => { box(xs[i + 1], xs[i + 2], y, h2); vertical(column.topics ? `Topics ${column.topics}` : "–", xs[i + 1], xs[i + 2], y, h2, "R"); });
        y += h2;
        // Level rows
        for (const row of data.rows) {
            const cellTexts = row.cells.map((list) => (list.length ? list.join("\n") : "…"));
            const h = Math.max(34, textHeight(`${row.short}\n${row.label}`, first, "B") + pad * 2, ...cellTexts.map((text, i) => textHeight(text, xs[i + 2] - xs[i + 1]) + pad * 2));
            if (y + h > doc.page.height - doc.page.margins.bottom - 60) { doc.addPage(); y = top; }
            box(xs[0], xs[1], y, h); center(`${row.short}\n${row.label}`, xs[0], xs[1], y, h, "B");
            cellTexts.forEach((text, i) => { box(xs[i + 1], xs[i + 2], y, h); center(text, xs[i + 1], xs[i + 2], y, h); });
            box(xs.at(-3), xs.at(-2), y, h); center(row.marks, xs.at(-3), xs.at(-2), y, h);
            box(xs.at(-2), xs.at(-1), y, h); center(row.percent, xs.at(-2), xs.at(-1), y, h);
            y += h;
        }
        // Totals
        const totalRow = (label, values, lastTwo) => {
            const h = 24;
            box(xs[0], xs[1], y, h); center(label, xs[0], xs[1], y, h, "B");
            values.forEach((value, i) => { box(xs[i + 1], xs[i + 2], y, h); center(value, xs[i + 1], xs[i + 2], y, h); });
            box(xs.at(-3), xs.at(-2), y, h); center(lastTwo[0], xs.at(-3), xs.at(-2), y, h, "B");
            box(xs.at(-2), xs.at(-1), y, h); center(lastTwo[1], xs.at(-2), xs.at(-1), y, h, "B");
            y += h;
        };
        totalRow("Total Marks", data.totals.marks, [data.totals.all, ""]);
        totalRow("Total Percentages", data.totals.percents, ["", "100%"]);
        doc.font("R").fontSize(7.5).fillColor("#334155");
        y += 8;
        for (const text of data.legend) { doc.text(text, left, y, { width }); y = doc.y + 2; }
        doc.end();
    });
}

module.exports = { buildTos, renderTosDocx, renderTosPdf, topicRange, sectionLetter };
