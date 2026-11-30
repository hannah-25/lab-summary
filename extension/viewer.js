// 뷰어 표시 로직 (lab-summary.html 의 표시 부분 이식).
// 데이터는 chrome.storage.local.lastLookupView 에서 읽고, 변경되면 라이브로 다시 렌더.
const $ = (id) => document.getElementById(id);
let viewerPatients = [];
let reportFormat = "legacy";

function formatOtherItems(items) {
  return (items || [])
    .map((item) => `[${item.date || "-"}] ${item.name}: ${item.result || "결과 대기"}`)
    .join("\n");
}

function setOptionalForm(textareaId, items) {
  const textarea = $(textareaId);
  const form = textarea.closest(".result-form");
  const text = formatOtherItems(items);
  textarea.value = text;
  form.hidden = !text;
}

function setTextForm(textareaId, text) {
  const textarea = $(textareaId);
  const form = textarea.closest(".result-form");
  textarea.value = text || "";
  form.hidden = !textarea.value.trim();
}

function generateFinalResult() {
  const sections = [
    $("viewerLab").value.trim(),
    $("viewerUa").value.trim(),
    $("viewerSputum").value.trim() && `Sputum\n${$("viewerSputum").value.trim()}`,
    $("viewerStool").value.trim() && `Stool\n${$("viewerStool").value.trim()}`,
    $("viewerVreCre").value.trim() && `VRE/CRE\n${$("viewerVreCre").value.trim()}`,
    $("viewerBloodCulture").value.trim() && `Blood culture\n${$("viewerBloodCulture").value.trim()}`
  ].filter(Boolean);
  $("viewerFinal").value = sections.join("\n\n");
}

// 섹션 제목용 "최근 ← 이전" (YYYYMMDD → M/D). 제목에만 표시되고 전체 결과 복사에는 안 들어간다.
function shortDate(date) {
  const d = String(date || "");
  return /^\d{8}$/.test(d) ? `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}` : "-";
}

function dateRange(recent, previous) {
  return recent || previous ? `${shortDate(recent)} ← ${shortDate(previous)}` : "";
}

function renderSummaries(patient) {
  const unavailable = reportFormat === "abnormal" && (
    (patient.lab && patient.labAbnormal === undefined) || (patient.ua && patient.uaAbnormal === undefined));
  $("reportFormatNotice").hidden = !unavailable;
  $("reportFormatNotice").textContent = unavailable
    ? "이전 저장 결과는 기존 양식으로 표시합니다. 새 양식을 사용하려면 다시 조회하세요." : "";
  setTextForm("viewerLab", patient.labDrafts?.[reportFormat]
    ?? (reportFormat === "abnormal" ? patient.labAbnormal ?? patient.lab : patient.lab));
  setTextForm("viewerUa", patient.uaDrafts?.[reportFormat]
    ?? (reportFormat === "abnormal" ? patient.uaAbnormal ?? patient.ua : patient.ua));
}

function changeReportFormat(format) {
  const patient = viewerPatients[Number($("patientSelect").value)];
  const next = format === "abnormal" ? "abnormal" : "legacy";
  if (next !== reportFormat) {
    if (patient) {
      patient.labDrafts ??= {};
      patient.labDrafts[reportFormat] = $("viewerLab").value;
      patient.uaDrafts ??= {};
      patient.uaDrafts[reportFormat] = $("viewerUa").value;
    }
    reportFormat = next;
    if (patient) {
      renderSummaries(patient);
      if ($("viewerFinal").value.trim()) generateFinalResult();
    }
  }
  $("reportFormat").value = reportFormat;
}

function renderPatient(index) {
  const patient = viewerPatients[index];
  if (!patient) return;
  $("viewerContent").hidden = false;
  $("viewerPatient").textContent = `${patient.name}${patient.chartNo ? ` (${patient.chartNo})` : ""}`;
  $("viewerLabDates").textContent = dateRange(patient.labRecentDate, patient.labPreviousDate);
  $("viewerUaDates").textContent = dateRange(patient.uaRecentDate, patient.uaPreviousDate);
  renderSummaries(patient);
  setOptionalForm("viewerSputum", patient.sputum);
  setOptionalForm("viewerStool", patient.stool);
  setOptionalForm("viewerVreCre", patient.vreCre);
  setOptionalForm("viewerBloodCulture", patient.bloodCulture);
  $("viewerFinal").value = "";
}

function loadViewerData(data) {
  viewerPatients = Array.isArray(data?.patients) ? data.patients : [];
  if (!viewerPatients.length) {
    $("viewerContent").hidden = true;
    $("patientSelect").hidden = true;
    $("reportFormatNotice").hidden = true;
    $("viewerStatus").textContent = "표시할 결과가 없습니다.";
    return;
  }

  // 오늘 결과 환자를 앞으로 정렬
  viewerPatients = [
    ...viewerPatients.filter((p) => p.isNewToday),
    ...viewerPatients.filter((p) => !p.isNewToday)
  ];

  const todayCount = viewerPatients.filter((p) => p.isNewToday).length;
  const select = $("patientSelect");
  select.replaceChildren();

  if (todayCount > 0) {
    const todayGroup = document.createElement("optgroup");
    todayGroup.label = `▶ 오늘 결과 (${todayCount}명)`;
    viewerPatients.filter((p) => p.isNewToday).forEach((patient, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = `${patient.name}${patient.chartNo ? ` (${patient.chartNo})` : ""}`;
      todayGroup.append(option);
    });
    select.append(todayGroup);
  }

  const prevPatients = viewerPatients.filter((p) => !p.isNewToday);
  if (prevPatients.length > 0) {
    const prevGroup = document.createElement("optgroup");
    prevGroup.label = `이전 결과 (${prevPatients.length}명)`;
    prevPatients.forEach((patient, i) => {
      const option = document.createElement("option");
      option.value = String(todayCount + i);
      option.textContent = `${patient.name}${patient.chartNo ? ` (${patient.chartNo})` : ""}`;
      prevGroup.append(option);
    });
    select.append(prevGroup);
  }

  select.hidden = viewerPatients.length < 2;
  $("viewerStatus").textContent = `전체 ${viewerPatients.length}명`;
  select.value = "0";
  renderPatient(0);
}

async function loadFromStorage() {
  try {
    const { lastLookupView, reportFormat: savedFormat } = await chrome.storage.local.get({
      lastLookupView: null, reportFormat: "legacy"
    });
    changeReportFormat(savedFormat);
    loadViewerData(lastLookupView);
  } catch {
    $("viewerStatus").textContent = "저장된 결과를 불러오지 못했어요. 창을 다시 열어주세요.";
  } finally {
    $("reportFormat").disabled = false;
  }
}

$("reportFormat").addEventListener("change", async (event) => {
  changeReportFormat(event.target.value);
  try {
    await chrome.storage.local.set({ reportFormat });
  } catch {
    $("viewerStatus").textContent = "정리 방식을 저장하지 못했어요. 이번 창에만 적용됩니다.";
  }
});
$("patientSelect").addEventListener("change", (event) => {
  renderPatient(Number(event.target.value));
});
$("generateFinal").addEventListener("click", generateFinalResult);
$("copyFinal").addEventListener("click", async () => {
  const text = $("viewerFinal").value.trim();
  if (!text) { $("viewerStatus").textContent = "복사할 결과가 없어요."; return; }
  try {
    await navigator.clipboard.writeText(text);
    $("viewerStatus").textContent = "전체 결과 복사 완료";
  } catch {
    $("viewerStatus").textContent = "브라우저에서 복사를 허용하지 않았어요.";
  }
});

// 새 조회가 들어오면(storage 변경) 라이브로 갱신
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.reportFormat) {
    changeReportFormat(changes.reportFormat.newValue);
  }
  if (area === "local" && changes.lastLookupView) {
    loadViewerData(changes.lastLookupView.newValue);
  }
});

loadFromStorage();
