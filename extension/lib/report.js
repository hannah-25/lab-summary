// report.mjs 의 혈액/UA 부분을 이식. (미생물 분기는 감시 기능에서 별도 처리하므로 제외)
import {
  buildBloodSummary, buildUaSummary, splitRecentAndPrevious,
  buildBloodSummaryRecent, buildUaSummaryRecent, buildBloodSummaryAbnormal, buildUaSummaryCompact
} from "./rules.js";
import { classifyRows, microItems } from "./classify.js";

function patientKey(row) {
  return row.chartNo || row.patientName || row.patientJno || "unknown";
}

export function groupByPatient(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = patientKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

export function uniqueRows(rows) {
  return [...new Map(rows.map((row) => [
    [row.patientJno, row.chartNo, row.name, row.result, row.flag, row.date, row.sample, row.parent].join("|"),
    row
  ])).values()];
}

// 혈액과 UA는 접수일이 다를 수 있으므로 섹션마다 자기 검사일을 붙인다.
function withDateLine(label, split, summary) {
  if (!split.recentDate && !split.previousDate) return summary;
  return `${label} 검사일 : ${split.recentDate || "-"} <- ${split.previousDate || "-"}\n${summary}`;
}

function withCompactDateLine(label, split, summary) {
  if (!summary) return "";
  const shortDate = (date) => date ? `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}` : "";
  const date = shortDate(split.recentDate);
  const previous = shortDate(split.previousDate);
  return `${date}${previous ? `(${previous})` : ""}${date ? " " : ""}${label}\n${summary}`;
}

function abnormalBloodSection(blood) {
  return blood.recentRows.length ? withCompactDateLine("Lab", blood,
    buildBloodSummaryAbnormal(blood.previousRows, blood.recentRows)) : "";
}

function compactUaSection(urine) {
  return withCompactDateLine("UA", urine, buildUaSummaryCompact(urine.previousRows, urine.recentRows));
}

// 환자 1명의 혈액/UA 텍스트 요약.
export function buildBloodUaReport(rows, { format = "legacy" } = {}) {
  const groups = classifyRows(rows);
  const identity = rows.find((row) => row.patientName || row.patientJno) ?? {};
  const title = [identity.patientName, identity.chartNo && `(${identity.chartNo})`]
    .filter(Boolean)
    .join(" ");

  const sections = [title || "환자 미확인"];
  const blood = splitRecentAndPrevious(groups.blood);
  const urine = splitRecentAndPrevious(groups.urine);
  sections.push(format === "abnormal" ? abnormalBloodSection(blood)
    : withDateLine("혈액", blood, buildBloodSummary(blood.previousRows, blood.recentRows)));
  sections.push(format === "abnormal" ? compactUaSection(urine)
    : withDateLine("UA", urine, buildUaSummary(urine.previousRows, urine.recentRows)));
  if (groups.unclassified.length) {
    sections.push(`미분류 : ${groups.unclassified.map((row) => `${row.name}: ${row.result}`).join("    ")}`);
  }
  return sections.filter(Boolean).join("\n\n");
}

function yesterday() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

function rowDate(row) {
  const date = String(row.date || row.accessionDate || "").replaceAll("-", "");
  return /^\d{8}$/.test(date) ? date : "";
}

function rowDates(rows) {
  return [...new Set(rows.map(rowDate).filter(Boolean))].sort().reverse();
}

// 뷰어(viewer.html)용 환자 구조체. (report.mjs buildPatientView 의 blood 모드 이식)
export function buildPatientView(rows, { includeOtherDates = false, otherMaxDates = 1 } = {}) {
  const groups = classifyRows(rows);
  const identity = rows.find((row) => row.patientName || row.chartNo) ?? {};
  const blood = splitRecentAndPrevious(groups.blood);
  const urine = splitRecentAndPrevious(groups.urine);
  const dates = rowDates(rows);
  const recentDate = blood.recentDate || (includeOtherDates ? dates[0] : "") || "";
  const previousDate = blood.previousDate || (!blood.recentDate && includeOtherDates ? dates[1] : "") || "";
  return {
    id: identity.chartNo || identity.patientJno || identity.patientName || "unknown",
    name: identity.patientName || "환자 미확인",
    chartNo: identity.chartNo || "",
    recentDate,
    previousDate,
    isNewToday: recentDate === yesterday(),
    labRecentDate: blood.recentDate,
    labPreviousDate: blood.previousDate,
    uaRecentDate: urine.recentDate,
    uaPreviousDate: urine.previousDate,
    lab:groups.blood.length ? buildBloodSummary(blood.previousRows, blood.recentRows) : "",
    labAbnormal: abnormalBloodSection(blood),
    ua: groups.urine.length ? buildUaSummary(urine.previousRows, urine.recentRows) : "",
    uaAbnormal: compactUaSection(urine),
    labRecent: groups.blood.length ? buildBloodSummaryRecent(blood.recentRows) : "",
    uaRecent: groups.urine.length ? buildUaSummaryRecent(urine.recentRows) : "",
    sputum: microItems(groups.sputum, { maxDates: otherMaxDates }),
    stool: microItems(groups.stool, { maxDates: otherMaxDates }),
    vreCre: microItems(groups.vre, { maxDates: Math.max(3, otherMaxDates) }),
    bloodCulture: microItems(groups.bloodCulture, { maxDates: otherMaxDates }),
    unclassified: groups.unclassified.map((row) => ({
      date: row.date || row.accessionDate || "",
      name: row.name,
      result: row.result
    }))
  };
}
