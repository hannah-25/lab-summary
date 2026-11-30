import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildBloodSummary, buildBloodSummaryAbnormal, buildUaSummaryCompact } from "./lib/rules.js";
import { buildBloodUaReport, buildPatientView } from "./lib/report.js";

const row = (name, result, flag = "", accessionDate = "20261126", sample = "Serum") => ({
  patientName: "테스트", chartNo: "C1", name, result, flag, accessionDate, sample
});
const previous = [row("WBC", "4641", "", "20261022"), row("CRP (정량)", "0.7", "", "20261022"),
  row("Sodium (Na)", "139", "", "20261022"), row("Potassium (K)", "4.2", "", "20261022")];
const recent = [row("WBC", "5636"), row("CRP (정량)", "5.6", "H"),
  row("Sodium (Na)", "133", "L"), row("Potassium (K)", "4.0")];

test("existing output remains unchanged", () => {
  assert.equal(buildBloodSummary(previous, recent),
    "Lab 결과 : WBC(5636)<-(4641)    CRP(5.6)H<-(0.7)    Na/K(133L/4.0)<-(139/4.2)");
});

test("groups current H/L only; missing, normal and pending values are excluded", () => {
  assert.equal(buildBloodSummaryAbnormal(previous, [...recent,
    row("Hemoglobin (Hb)", "8.8", " l "), row("Glucose", "140", "H"),
    row("Creatinine", "보고예정", "H"), row("Albumin", "", "L")]),
  "▲ CRP 5.6(0.7)    Glu 140\n▼ Na 133(139)    Hb 8.8");
  assert.equal(buildBloodSummaryAbnormal([row("WBC", "15000", "H")], [row("WBC", "5636")]),
    "H/L 표시 항목 없음");
  assert.equal(buildBloodSummaryAbnormal([], [row("CRP (정량)", "5.6", "H")]), "▲ CRP 5.6");
});

test("comparison uses one blood date, never fills from older dates, and keeps UA separate", () => {
  const rows = [...recent, ...previous, row("Creatinine", "1.22", "H"),
    row("Creatinine", "1.33", "H", "20260901"),
    row("Protein", "1+", "H", "20261126", "Urine"),
    row("Protein", "2+", "H", "20261101", "Urine")];
  const view = buildPatientView(rows);
  assert.equal(view.labAbnormal, "11/26(10/22) Lab\n▲ CRP 5.6(0.7)    Cr 1.22\n▼ Na 133(139)");
  assert.equal(view.labPreviousDate, "20261022");
  assert.equal(view.uaPreviousDate, "20261101");
  const report = buildBloodUaReport(rows, { format: "abnormal" });
  assert.ok(report.includes(view.labAbnormal));
  assert.equal(view.uaAbnormal, "11/26(11/1) UA\nPro 1+(2+)");
  assert.ok(report.includes(view.uaAbnormal));
  assert.ok(!report.includes("1.33"));
  assert.ok(buildBloodUaReport(rows).includes("혈액 검사일 : 20261126 <- 20261022\n" + view.lab));
  assert.ok(buildBloodUaReport(rows).includes("UA 검사일 : 20261126 <- 20261101\n" + view.ua));
});

test("UA is one line without arrows or H/L suffixes and omits current normal results", () => {
  const ua = (name, value, flag = "", reference = "Negative") => ({
    ...row(name, value, flag, "20261126", "Urine"), reference
  });
  const before = [ua("Nitrite", "Negative"), ua("Protein", "2+", "H"), ua("Glucose", "1+", "H")];
  const now = [ua("Nitrite", "Positive(+)"), ua("Protein", "1+", "H"), ua("Glucose", "Negative"),
    ua("RBC", "20-30", "", "0-2"), ua("PH", "4", "L", "5-8")];
  assert.equal(buildUaSummaryCompact(before, now), "pH 4    Nit p(+)(Negative)    Pro 1+(2+)    uRBC 20-30");
  assert.equal(buildUaSummaryCompact(before, [ua("Protein", "Negative")]), "");
  assert.equal(buildUaSummaryCompact([], [ua("Protein", "보고예정", "H")]), "");
  const view = buildPatientView([ua("Protein", "Negative")]);
  assert.equal(view.uaAbnormal, "");
  assert.equal(buildBloodUaReport([ua("Protein", "Negative")], { format: "abnormal" }), "테스트 (C1)");
});

const viewerSource = await readFile(new URL("./viewer.js", import.meta.url), "utf8");
function element() {
  return { value: "", textContent: "", hidden: false, disabled: false, handlers: {},
    classList: { add() {} },
    form: { hidden: false }, closest() { return this.form; }, append() {}, appendChild() {}, replaceChildren() {},
    addEventListener(type, handler) { this.handlers[type] = handler; } };
}
async function viewer({ format, patient = buildPatientView([...recent, ...previous]), failSave = false } = {}) {
  const elements = new Map();
  const get = (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const saved = { lastLookupView: { patients: [patient] }, ...(format && { reportFormat: format }) };
  let changed, copied;
  runInNewContext(viewerSource, {
    document: { getElementById: get, createElement: element },
    navigator: { clipboard: { writeText: async (text) => { copied = text; } } },
    chrome: { storage: { local: {
      get: async (defaults) => structuredClone({ ...defaults, ...saved }),
      set: async (patch) => {
        if (failSave) throw new Error("storage unavailable");
        Object.assign(saved, patch);
        changed({ reportFormat: { newValue: patch.reportFormat } }, "local");
      }
    }, onChanged: { addListener(handler) { changed = handler; } } } }
  });
  await new Promise(setImmediate);
  return { get, saved, changed, copied: () => copied,
    choose: async (value) => { get("reportFormat").value = value;
      await get("reportFormat").handlers.change({ target: get("reportFormat") }); } };
}

test("format persists, preserves edits, refreshes final copy, and restores after reopening", async () => {
  const app = await viewer();
  assert.equal(app.get("reportFormat").value, "legacy");
  app.get("viewerLab").value = "기존 양식 편집";
  app.get("viewerUa").value = "UA 편집";
  app.get("generateFinal").handlers.click();
  await app.choose("abnormal");
  assert.equal(app.saved.reportFormat, "abnormal");
  assert.match(app.get("viewerFinal").value, /11\/26\(10\/22\) Lab\n▲ CRP 5.6\(0.7\)\n▼ Na 133\(139\)/);
  assert.equal(app.get("viewerUa").value, "");
  assert.ok(!app.get("viewerFinal").value.includes("UA 편집"));
  app.get("viewerUa").value = "새 UA 편집";
  app.get("viewerLab").value = "새 양식 편집";
  await app.choose("legacy");
  assert.equal(app.get("viewerLab").value, "기존 양식 편집");
  assert.equal(app.get("viewerUa").value, "UA 편집");
  await app.choose("abnormal");
  assert.equal(app.get("viewerLab").value, "새 양식 편집");
  assert.equal(app.get("viewerUa").value, "새 UA 편집");
  await app.get("copyFinal").handlers.click();
  assert.equal(app.copied(), "새 양식 편집\n\n새 UA 편집");
  const reopened = await viewer({ format: app.saved.reportFormat });
  assert.equal(reopened.get("reportFormat").value, "abnormal");
  assert.match(reopened.get("viewerLab").value, /^11\/26\(10\/22\) Lab\n▲/);
  reopened.changed({ lastLookupView: { newValue: { patients: [buildPatientView([row("WBC", "12000", "H")])] } } }, "local");
  assert.equal(reopened.get("viewerLab").value, "11/26 Lab\n▲ WBC 12000");
});

test("old saved results and save errors have visible notices", async () => {
  const old = await viewer({ format: "abnormal", patient: { name: "테스트", lab: "이전 결과" } });
  assert.equal(old.get("viewerLab").value, "이전 결과");
  assert.equal(old.get("reportFormatNotice").hidden, false);
  const failing = await viewer({ failSave: true });
  await failing.choose("abnormal");
  assert.match(failing.get("viewerStatus").textContent, /저장하지 못했어요/);
});

test("popup summary and clipboard follow the saved format and live format changes", async () => {
  const elements = new Map();
  const get = (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  let changed, copied, savedFormat;
  const store = { watchlist: [], notifications: [] };
  const source = await readFile(new URL("./popup.js", import.meta.url), "utf8");
  runInNewContext(source, {
    document: { getElementById: get, querySelectorAll: () => [], createElement: element },
    navigator: { clipboard: { writeText: async (text) => { copied = text; } } },
    setTimeout() {},
    chrome: { runtime: {
      getURL() { throw new Error("no dev tools"); },
      sendMessage: async (msg) => msg.type === "bloodLookup"
        ? { status: "ok", reports: ["기존 결과"], abnormalReports: ["▲ 새 결과"] } : store
    }, storage: { local: {
      get: async () => ({ reportFormat: "abnormal" }),
      set: async (patch) => { savedFormat = patch.reportFormat; }
    },
      onChanged: { addListener(handler) { changed = handler; } } } }
  });
  await new Promise(setImmediate);
  assert.equal(get("reportFormat").value, "abnormal");
  assert.equal(get("reportFormat").disabled, false);
  get("lookupNames").value = "테스트";
  await get("lookupBtn").handlers.click();
  assert.equal(get("lookupOut").textContent, "▲ 새 결과");
  await get("copyBtn").handlers.click();
  assert.equal(copied, "▲ 새 결과");
  changed({ reportFormat: { newValue: "legacy" } }, "local");
  assert.equal(get("reportFormat").value, "legacy");
  assert.equal(get("lookupOut").textContent, "기존 결과");
  get("reportFormat").value = "abnormal";
  await get("reportFormat").handlers.change({ target: get("reportFormat") });
  assert.equal(savedFormat, "abnormal");
  assert.equal(get("lookupOut").textContent, "▲ 새 결과");
});
