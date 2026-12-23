// ============================================================================
// ⚠️  STOP — before pasting a full copy of this file:
// Make sure you started from the CURRENT version on main (GitHub → Raw),
// NOT an old local copy. Three overwrites from stale copies (Jul/Aug/Nov 2026)
// deleted the Assistant tab and Audits module. A GitHub check ("App guard")
// now blocks changes that drop protected features or break the build.
// Easiest safe route: ask Claude to make the change for you.
// ============================================================================
import React, { useState, useEffect, useCallback, useRef } from "react";
// xlsx is only needed for the export buttons; it is loaded on demand inside the
// export functions (dynamic import) to keep it out of the initial bundle.
import { supabase, signIn, signOut, getUser, onAuthChange, isRecoveryLink, onPasswordRecovery, setNewPassword } from "./supabaseClient.js";

// ── Supabase data hooks ──
// Safe (non-sensitive) employee columns a supervisor is allowed to read. The
// hidden columns (pin, phone, pay, DOB, RTW, private_notes…) are column-revoked
// at the database, so managers read the full row through the app_employees_full
// RPC and supervisors get only this list.
const EMP_SAFE_COLS = "id, name, role, username, account_type, archived, is_driver, employment_type_id, employment_type, start_date, end_date, employment_start_date, employment_end_date, pick_history, doc_checks, notes, track_pick_rate, pick_start_week, onboarding_status, onboarding_required, company_id, pay_period, set_start_time, set_end_time";

function mapEmpRow(e) {
  return {
    id: e.id, name: e.name, role: e.role, pin: e.pin || "", username: e.username || "",
    accountType: e.account_type || "employee",
    employmentType: e.employment_type || "permanent",
    phone: e.phone || "",
    startDate: e.start_date, endDate: e.end_date || "",
    pickHistory: e.pick_history || [],
    docChecks: e.doc_checks || {}, notes: e.notes || "", privateNotes: e.private_notes || "",
    trackPickRate: e.track_pick_rate !== false,
    pickStartWeek: e.pick_start_week || 1,
    archived: e.archived || false,
    // Personal & compliance (shared with the Harvest app; managers only)
    email: e.email || "", companyId: e.company_id || "", nationality: e.nationality || "",
    rtwProofType: e.rtw_proof_type || "", rtwProofNotes: e.rtw_proof_notes || "",
    rtwReviewDate: e.rtw_review_date || "", rtwProofFilePath: e.rtw_proof_file_path || ""
  };
}

function empToRow(emp) {
  return {
    id: emp.id, name: emp.name, role: emp.role, pin: emp.pin, username: emp.username || "",
    account_type: emp.accountType || "employee", archived: emp.archived || false,
    employment_type: emp.employmentType || "permanent",
    phone: emp.phone || "",
    start_date: emp.startDate, end_date: emp.endDate || null,
    pick_history: emp.pickHistory,
    doc_checks: emp.docChecks, notes: emp.notes, private_notes: emp.privateNotes,
    track_pick_rate: emp.trackPickRate !== false
  };
}

function useEmployees() {
  const [emps, setEmps] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const roleRef = useRef(null);

  // role: 'manager' → full rows via RPC; 'supervisor' → safe columns only;
  // anything else (employee / no-access / signed-out) → no list needed.
  const fetchEmps = useCallback(async (role) => {
    if (role !== undefined) roleRef.current = role;
    const r = roleRef.current;
    try {
      let data = [];
      if (r === "manager") {
        const res = await supabase.rpc("app_employees_full");
        data = res.data || [];
      } else if (r === "supervisor") {
        const res = await supabase.from("employees").select(EMP_SAFE_COLS);
        data = res.data || [];
      }
      setEmps(data.map(mapEmpRow).sort((a, b) => a.name.localeCompare(b.name)));
    } catch (e) { console.error("PeopleTrack: failed to load employees", e); }
    finally { setLoaded(true); }
  }, []);

  // Don't block the login screen on employee data: the list is fetched only
  // once a manager/supervisor session is known (via refresh(role)).
  useEffect(() => { setLoaded(true); }, []);

  const saveEmp = useCallback(async (emp) => {
    // Managers only. supabase-js .upsert() is refused under the column-level
    // SELECT grants, so saves go through the manager-only SECURITY DEFINER fn.
    await supabase.rpc("app_save_employee", { p: empToRow(emp) });
    await fetchEmps();
  }, [fetchEmps]);

  const deleteEmp = useCallback(async (id) => {
    await supabase.from("employees").delete().eq("id", id);
    await fetchEmps();
  }, [fetchEmps]);

  return { emps, setEmps: (updater) => {
    const next = typeof updater === "function" ? updater(emps) : updater;
    setEmps(next);
    // Sync all changed employees
    next.forEach(emp => {
      const old = emps.find(e => e.id === emp.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(emp)) {
        supabase.rpc("app_save_employee", { p: empToRow(emp) }).then(() => {});
      }
    });
  }, saveEmp, deleteEmp, loaded, refresh: fetchEmps };
}

function useDocs() {
  const [docs, setDocs] = useState([]);
  const [loaded, setLoaded] = useState(false);

  const fetchDocs = useCallback(async () => {
    try {
    const { data } = await supabase.from("documents").select("*");
    if (data) setDocs(data.map(d => ({
      id: d.id, name: d.name, type: d.type, url: d.url || "",
      assignedTo: d.assigned_to || ["all"], contractText: d.contract_text || "",
      reviewMonths: d.review_months || 12, fields: d.fields || [], translations: d.translations || {}
    })));
    } catch (e) { console.error("PeopleTrack: failed to load documents", e); }
    finally { setLoaded(true); }
  }, []);

  useEffect(() => { fetchDocs(); }, [fetchDocs]);

  const saveDoc = useCallback(async (doc) => {
    await supabase.from("documents").upsert({
      id: doc.id, name: doc.name, type: doc.type, url: doc.url,
      assigned_to: doc.assignedTo, contract_text: doc.contractText,
      review_months: doc.reviewMonths || 12, fields: doc.fields || [], translations: doc.translations || {}
    });
    await fetchDocs();
  }, [fetchDocs]);

  const deleteDoc = useCallback(async (id) => {
    await supabase.from("documents").delete().eq("id", id);
    await fetchDocs();
  }, [fetchDocs]);

  return { docs, setDocs: (updater) => {
    const next = typeof updater === "function" ? updater(docs) : updater;
    setDocs(next);
    next.forEach(doc => {
      const old = docs.find(d => d.id === doc.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(doc)) {
        supabase.from("documents").upsert({
          id: doc.id, name: doc.name, type: doc.type, url: doc.url,
          assigned_to: doc.assignedTo, contract_text: doc.contractText,
          review_months: doc.reviewMonths || 12, fields: doc.fields || [], translations: doc.translations || {}
        }).then(() => {});
      }
    });
  }, saveDoc, deleteDoc, loaded, refresh: fetchDocs };
}

// Language stored locally per device (intentionally - each person picks their own)
function useLang() {
  const [lang, setLang] = useState(() => {
    try { return localStorage.getItem("pt_lang") || "en"; } catch { return "en"; }
  });
  const set = useCallback((l) => { setLang(l); try { localStorage.setItem("pt_lang", l); } catch {} }, []);
  return [lang, set];
}

// ── Onboarding hooks ──
function useOnboardingDocs() {
  const [obDocs, setObDocs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const fetch_ = useCallback(async () => {
    try {
    const { data } = await supabase.from("onboarding_documents").select("*").eq("active", true).order("sort_order");
    if (data) setObDocs(data);
    } catch (e) { console.error("PeopleTrack: failed to load onboarding documents", e); }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { fetch_(); }, [fetch_]);
  return { obDocs, loaded, refresh: fetch_ };
}

function useOnboardingSubs() {
  const [subs, setSubs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const roleRef = useRef(null);
  const fetch_ = useCallback(async (role) => {
    if (role !== undefined) roleRef.current = role;
    const r = roleRef.current;
    try {
      if (r === "manager") {
        // Deliberately exclude signature_png / manager_signature_png: they are large
        // base64 images (~2 MB across the table) and this list is refetched every 30s.
        // Signatures are fetched per-submission via fetchSubSignatures() when viewed.
        const { data } = await supabase.from("onboarding_submissions").select("id, employee_id, document_id, submitted_at, reviewed_at, reviewed_by, answers, status, flag_reasons, manager_notes, created_at, updated_at");
        setSubs(data || []);
      } else if (r === "supervisor") {
        // Supervisor sees status only — never answers or signatures.
        const { data } = await supabase.rpc("app_onboarding_status");
        setSubs((data || []).map(s => ({
          id: `${s.employee_id}_${s.document_id}`,
          employee_id: s.employee_id, document_id: s.document_id,
          status: s.status, submitted_at: s.submitted_at, reviewed_at: s.reviewed_at,
        })));
      } else {
        setSubs([]);
      }
    } catch (e) { console.error("PeopleTrack: failed to load onboarding submissions", e); }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { setLoaded(true); }, []);
  const saveSub = useCallback(async (sub) => {
    // Managers only (supervisors never call this — the view is read-only for them).
    await supabase.from("onboarding_submissions").upsert(sub);
    await fetch_();
  }, [fetch_]);
  return { subs, loaded, saveSub, refresh: fetch_ };
}

// Fetch the two signature images for one submission on demand (see useOnboardingSubs).
async function fetchSubSignatures(subId) {
  const { data } = await supabase.from("onboarding_submissions").select("signature_png, manager_signature_png").eq("id", subId).single();
  return data || {};
}

// ── Audit hooks ──
function useAudits() {
  const [audits, setAudits] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const fetch_ = useCallback(async () => {
    try {
    const { data } = await supabase.from("audits").select("*");
    if (data) setAudits(data.map(a => ({
      id: a.id, scheme: a.scheme, title: a.title,
      auditDate: a.audit_date || "", status: a.status || "planning",
      items: a.items || [], createdAt: a.created_at
    })).sort((x, y) => (y.createdAt || "").localeCompare(x.createdAt || "")));
    } catch (e) { console.error("PeopleTrack: failed to load audits", e); }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { fetch_(); }, [fetch_]);
  const saveAudit = useCallback(async (a) => {
    await supabase.from("audits").upsert({
      id: a.id, scheme: a.scheme, title: a.title,
      audit_date: a.auditDate || null, status: a.status || "planning",
      items: a.items || []
    });
    await fetch_();
  }, [fetch_]);
  const deleteAudit = useCallback(async (id) => {
    await supabase.from("audits").delete().eq("id", id);
    await fetch_();
  }, [fetch_]);
  return { audits, loaded, saveAudit, deleteAudit, refresh: fetch_ };
}

// Flagging: check questionnaire answers for "yes" on flagged questions
function computeFlags(doc, answers) {
  if (doc.kind !== "questionnaire") return [];
  const body = doc.body;
  const flags = [];
  (body.questions || []).forEach(q => {
    const ans = answers?.[q.id]?.value;
    if (q.flag_on && ans === q.flag_on) {
      flags.push({ questionId: q.id, question: q.text, answer: ans });
    }
  });
  return flags;
}

const todayDate = () => new Date().toISOString().slice(0, 10);
const nowDateTime = () => { const d = new Date(); return d.toISOString().slice(0, 10) + " " + d.toTimeString().slice(0, 5); };
function getTarget(wk) { if (wk <= 0) return 14; const ramp = 14 + (wk - 1) * 0.75; if (ramp >= 27) return 27; return Math.round(ramp * 10) / 10; }
function getAssignedDocs(docs, empId) { return docs.filter(d => d.assignedTo?.includes("all") || d.assignedTo?.includes(empId)); }
const docPct = (ch, aDocs) => { if (!aDocs.length) return 0; return Math.round((Object.keys(ch).filter(k => aDocs.some(d => d.id === k)).length / aDocs.length) * 100); };

// Check SOP review status: "ok" | "due_soon" (within 30 days) | "overdue" | "not_reviewed"
function getReviewStatus(docCheck, reviewMonths) {
  if (!docCheck || !reviewMonths) return "not_reviewed";
  const reviewDate = new Date(docCheck.dateTime || docCheck.date);
  const now = new Date();
  const dueDate = new Date(reviewDate);
  dueDate.setMonth(dueDate.getMonth() + reviewMonths);
  const warnDate = new Date(dueDate);
  warnDate.setDate(warnDate.getDate() - 30);
  if (now > dueDate) return "overdue";
  if (now > warnDate) return "due_soon";
  return "ok";
}

const LANG_NAMES = { en:"English",bg:"Bulgarian",kk:"Kazakh",ky:"Kyrgyz",mk:"Macedonian",ru:"Russian",uk:"Ukrainian",lt:"Lithuanian",sq:"Albanian",uz:"Uzbek" };

// Canonical employee roles. Stored lower-case in employees.role; displayed via roleLabel().
// Legacy free-text values (older archived records) fall through to their raw value.
const ROLES = [
  { value: "picker", label: "Picker" },
  { value: "operative", label: "Operative" },
  { value: "supervisor", label: "Supervisor" },
  { value: "casual", label: "Casual" }
];
function roleLabel(val) { const r = ROLES.find(r => r.value === val); return r ? r.label : val || "—"; }
function isLegacyRole(val) { return !!val && !ROLES.some(r => r.value === val); }

// Onboarding documents can be limited to some workers (e.g. chemical users,
// packhouse, accommodation residents): body.audience other than "all" means the
// document only applies to employees listed in body.assigned_to.
function obDocAppliesTo(doc, empId) {
  const b = (doc && doc.body) || {};
  if (!b.audience || b.audience === "all") return true;
  return Array.isArray(b.assigned_to) && b.assigned_to.includes(empId);
}
const OB_AUDIENCE_LABELS = { chemical_users: "Chemical users", packhouse: "Packhouse machine users", residents: "Accommodation residents" };

async function translateText(text, targetLang) {
  if (targetLang === "en") return text;
  try {
    const res = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, targetLang: LANG_NAMES[targetLang] || targetLang })
    });
    const data = await res.json();
    if (data.error) { console.error("Translation API error:", data.error, data.details || ""); return "[TRANSLATION ERROR: " + data.error + "] " + text; }
    return data.translated || text;
  } catch (e) { console.error("Translation fetch error:", e); return "[FETCH ERROR] " + text; }
}

// Pre-translate a contract (text + field labels) into every non-English language
// once, so workers open it instantly. Returns { [lang]: { text, labels } }.
async function buildTranslations(text, fields) {
  const langs = Object.keys(LANG_NAMES).filter(l => l !== "en");
  const out = {};
  await Promise.all(langs.map(async (l) => {
    const [tText, labelResults] = await Promise.all([
      text ? translateText(text, l) : Promise.resolve(""),
      Promise.all((fields || []).map(f => translateText(f.label, l))),
    ]);
    const labels = {};
    (fields || []).forEach((f, i) => { labels[f.id] = labelResults[i]; });
    out[l] = { text: tText, labels };
  }));
  return out;
}

function buildCertHtml(docName, chk) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Contract Certificate</title><style>body{font-family:'Segoe UI',Arial,sans-serif;max-width:700px;margin:40px auto;padding:40px;color:#222;line-height:1.6}h1{font-size:22px;border-bottom:2px solid #2563eb;padding-bottom:12px;color:#1e40af}.f{margin:12px 0;padding:12px 16px;background:#f8f9fa;border-radius:8px;border:1px solid #e5e7eb}.fl{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#888;margin-bottom:4px}.fv{font-size:15px;font-weight:600}.d{margin:20px 0;padding:16px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:13px;color:#92400e}.sb{margin-top:16px;padding:20px;border:1px solid #333;border-radius:8px;text-align:center;background:#14171f;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sb img{max-width:300px;height:auto}.ft{margin-top:40px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:11px;color:#999;text-align:center}</style></head><body><h1>Contract Signing Certificate</h1><div class="f"><div class="fl">Document</div><div class="fv">${docName}</div></div><div class="f"><div class="fl">Full Name</div><div class="fv">${chk.typedName||chk.signedBy||"N/A"}</div></div><div class="f"><div class="fl">Date &amp; Time</div><div class="fv">${chk.dateTime||chk.date}</div></div><div class="d"><strong>Declaration:</strong><br/>"I confirm that I have read, understood, and agree to the terms of this document. I have scrolled through and reviewed the full contract text."</div><div class="f"><div class="fl">Scrolled to bottom</div><div class="fv">✓ Confirmed</div></div><div class="f"><div class="fl">Read &amp; understood</div><div class="fv">✓ Confirmed</div></div><h2 style="font-size:16px;color:#555;margin-top:30px">Signature</h2><div class="sb">${chk.sig && chk.sig !== "demo" ? `<img src="${chk.sig}" alt="Signature"/>` : '<p style="color:#999">No signature on file</p>'}</div><div class="ft">Generated by PeopleTrack</div></body></html>`;
}
function downloadCert(docName, chk) {
  const html = buildCertHtml(docName, chk);
  const blob = new Blob([html], { type: "text/html" }); const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = `Contract_${(chk.typedName||chk.signedBy||"unknown").replace(/\s+/g,"_")}_${chk.date||todayDate()}.html`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
}
// Open the signing certificate (incl. signature image) in a new tab so a manager
// can view a contract that was signed in-app. Falls back to download if the
// browser blocks the pop-up.
function openCert(docName, chk) {
  const html = buildCertHtml(docName, chk);
  const w = window.open("", "_blank");
  if (w && w.document) { w.document.open(); w.document.write(html); w.document.close(); }
  else { downloadCert(docName, chk); }
}

// Download onboarding document audit certificate
async function downloadOnboardingCert(doc, sub, empName) {
  // Signatures are not loaded with the submissions list — fetch them for this cert.
  if (!sub.signature_png && !sub.manager_signature_png) {
    sub = { ...sub, ...(await fetchSubSignatures(sub.id)) };
  }
  const body = doc.body;
  let answersHtml = "";

  if (doc.kind === "acknowledge") {
    answersHtml = `<div class="f"><div class="fl">Type</div><div class="fv">Read &amp; Acknowledge</div></div>`;
    (body.sections || []).forEach(sec => {
      answersHtml += `<div class="sec"><div class="sec-t">${sec.title}</div><div class="sec-c">${sec.content}</div></div>`;
    });
    answersHtml += `<div class="f"><div class="fl">Employee acknowledged all sections</div><div class="fv">✓ Confirmed</div></div>`;
  } else if (doc.kind === "checklist") {
    answersHtml = `<div class="f"><div class="fl">Type</div><div class="fv">Training Checklist</div></div>`;
    const items = body.items || [];
    const ticked = sub.answers?.items || {};
    const tickedCount = items.filter(it => ticked[it.id]).length;
    answersHtml += `<div class="f"><div class="fl">Completion</div><div class="fv">${tickedCount} / ${items.length} items confirmed</div></div>`;
    answersHtml += `<table class="tbl"><thead><tr><th>Item</th><th>Status</th></tr></thead><tbody>`;
    items.forEach(it => {
      const done = !!ticked[it.id];
      answersHtml += `<tr><td>${it.text}</td><td style="color:${done ? '#16a34a' : '#dc2626'};font-weight:700">${done ? '✓ Completed' : '✗ Not completed'}</td></tr>`;
    });
    answersHtml += `</tbody></table>`;
  } else if (doc.kind === "questionnaire") {
    answersHtml = `<div class="f"><div class="fl">Type</div><div class="fv">Health / Safety Questionnaire</div></div>`;
    const questions = body.questions || [];
    const hasFlags = (sub.flag_reasons || []).length > 0;
    if (hasFlags) {
      answersHtml += `<div class="flag"><strong>⚠ FLAGGED ANSWERS (${sub.flag_reasons.length})</strong><br/>`;
      sub.flag_reasons.forEach(f => { answersHtml += `• ${f.question} — answered <strong>${f.answer}</strong><br/>`; });
      answersHtml += `</div>`;
    }
    answersHtml += `<table class="tbl"><thead><tr><th>Question</th><th>Answer</th><th>Flagged</th></tr></thead><tbody>`;
    questions.forEach(q => {
      const val = sub.answers?.[q.id]?.value || "—";
      const flagged = q.flag_on && val === q.flag_on;
      answersHtml += `<tr style="${flagged ? 'background:#fef2f2' : ''}"><td>${q.text}</td><td style="font-weight:700;color:${val === 'yes' ? '#b91c1c' : '#16a34a'}">${val.toUpperCase()}</td><td>${flagged ? '⚠ YES' : '—'}</td></tr>`;
    });
    answersHtml += `</tbody></table>`;
  }

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Onboarding Certificate - ${doc.title}</title>
<style>
body{font-family:'Segoe UI',Arial,sans-serif;max-width:750px;margin:40px auto;padding:40px;color:#222;line-height:1.6}
h1{font-size:22px;border-bottom:2px solid #2563eb;padding-bottom:12px;color:#1e40af;margin-bottom:20px}
h2{font-size:16px;color:#555;margin-top:30px;margin-bottom:10px}
.f{margin:10px 0;padding:12px 16px;background:#f8f9fa;border-radius:8px;border:1px solid #e5e7eb}
.fl{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#888;margin-bottom:4px}
.fv{font-size:15px;font-weight:600;color:#222}
.sec{margin:10px 0;padding:12px 16px;background:#fff;border:1px solid #e5e7eb;border-radius:8px}
.sec-t{font-weight:700;font-size:14px;margin-bottom:4px;color:#1e40af}
.sec-c{font-size:13px;color:#555}
.flag{margin:16px 0;padding:14px 16px;background:#fef2f2;border:2px solid #fca5a5;border-radius:8px;font-size:13px;color:#991b1b}
.tbl{width:100%;border-collapse:collapse;margin:12px 0;font-size:13px}
.tbl th{text-align:left;padding:8px 10px;background:#f1f5f9;border:1px solid #e2e8f0;font-size:11px;text-transform:uppercase;color:#64748b}
.tbl td{padding:8px 10px;border:1px solid #e2e8f0}
.sb{margin-top:16px;padding:20px;border:1px solid #333;border-radius:8px;text-align:center;background:#14171f;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sb img{max-width:300px;height:auto}
.decl{margin:16px 0;padding:14px 16px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:13px;color:#92400e}
.ft{margin-top:40px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:11px;color:#999;text-align:center}
.row{display:flex;gap:20px;margin-top:20px}
.row>div{flex:1}
@media print{body{margin:20px;padding:20px}}
</style></head><body>
<h1>Onboarding Document — Audit Record</h1>

<div class="f"><div class="fl">Document</div><div class="fv">${doc.title}</div></div>
<div class="f"><div class="fl">Employee</div><div class="fv">${empName}</div></div>
<div class="f"><div class="fl">Submitted</div><div class="fv">${sub.submitted_at ? new Date(sub.submitted_at).toLocaleString() : "N/A"}</div></div>
<div class="f"><div class="fl">Status</div><div class="fv" style="color:${sub.status==='approved'?'#16a34a':sub.status==='rejected'?'#dc2626':'#d97706'}">${(sub.status || "pending").toUpperCase()}</div></div>
${sub.reviewed_at ? `<div class="f"><div class="fl">Reviewed</div><div class="fv">${new Date(sub.reviewed_at).toLocaleString()}</div></div>` : ""}
${sub.manager_notes ? `<div class="f"><div class="fl">Manager Notes</div><div class="fv">${sub.manager_notes}</div></div>` : ""}

<h2>Document Content &amp; Answers</h2>
${answersHtml}

<div class="decl"><strong>Employee Declaration:</strong><br/>
"I, ${empName}, confirm that I have read, understood, and completed this document truthfully."</div>

<div class="row">
<div>
<h2>Employee Signature</h2>
<div class="sb">${sub.signature_png ? `<img src="${sub.signature_png}" alt="Employee Signature"/>` : '<p style="color:#999">No signature on file</p>'}</div>
<div style="font-size:11px;color:#888;margin-top:6px;text-align:center">${empName} · ${sub.submitted_at ? new Date(sub.submitted_at).toLocaleString() : ""}</div>
</div>
<div>
<h2>Manager Countersignature</h2>
<div class="sb">${sub.manager_signature_png ? `<img src="${sub.manager_signature_png}" alt="Manager Signature"/>` : '<p style="color:#999">No countersignature on file</p>'}</div>
<div style="font-size:11px;color:#888;margin-top:6px;text-align:center">${sub.reviewed_at ? `Reviewed ${new Date(sub.reviewed_at).toLocaleString()}` : ""}</div>
</div>
</div>

<div class="ft">Generated by PeopleTrack · This document is an audit record of an onboarding submission within the PeopleTrack system.<br/>Document ID: ${doc.id} · Submission ID: ${sub.id}</div>
</body></html>`;

  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Onboarding_${doc.title.replace(/[^a-zA-Z0-9]/g, "_")}_${empName.replace(/\s+/g, "_")}_${todayDate()}.html`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
}

async function exportXLS(emps, docs, t) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(emps.map(emp => { const ad = getAssignedDocs(docs, emp.id); const last = emp.pickHistory[emp.pickHistory.length-1]; return { Employee:emp.name, Role:roleLabel(emp.role), Start:emp.startDate||"", "Pick Rate":last?last.rate:"N/A", Target:last?getTarget(last.wk):"N/A", "Meets Target":last?(last.rate>=getTarget(last.wk)?"Yes":"No"):"N/A", "Doc %":docPct(emp.docChecks,ad)+"%", Done:`${ad.filter(d=>emp.docChecks[d.id]).length}/${ad.length}` }; })), "Overview");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(emps.map(emp => { const row = { Employee:emp.name }; docs.forEach(d => { const a = d.assignedTo?.includes("all")||d.assignedTo?.includes(emp.id); if(!a)row[d.name]="Not Assigned"; else if(emp.docChecks[d.id]){const c=emp.docChecks[d.id]; if(c.status==="signed") row[d.name]=`SIGNED - Confirmed ${c.signedConfirmedAt||c.dateTime||c.date}`; else if(c.status==="opened") row[d.name]=`OPENED ${c.dateTime||c.date} - Awaiting signature`; else row[d.name]=`Reviewed ${c.dateTime||c.date}`;} else row[d.name]="INCOMPLETE"; }); return row; })), "Document Status");
  const pr=[]; emps.forEach(e=>e.pickHistory.forEach(p=>pr.push({Employee:e.name,Week:p.wk,Date:p.date,Rate:p.rate,Target:getTarget(p.wk),Met:p.rate>=getTarget(p.wk)?"Yes":"No"}))); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pr.length?pr:[{Note:"No data"}]), "Pick Rates");
  XLSX.writeFile(wb, `PeopleTrack_${todayDate()}.xlsx`);
}

// ══════════════ AUDIT MODULE ══════════════
// Status vocabulary used across audit checklist items.
const AUDIT_STAT = {
  not_started: { label: "Not started", color: "#7d829a", bg: "rgba(125,130,154,0.12)" },
  in_progress: { label: "In progress", color: "#eab308", bg: "rgba(234,179,8,0.1)" },
  ready:       { label: "Ready",       color: "#22c55e", bg: "rgba(34,197,94,0.1)" },
  attention:   { label: "Attention",   color: "#ef4444", bg: "rgba(239,68,68,0.1)" },
  na:          { label: "N/A",         color: "#4a4f65", bg: "rgba(74,79,101,0.12)" },
};
const AUDIT_STAT_ORDER = ["not_started", "in_progress", "ready", "na"];

// The assurance schemes this app helps you prepare for. Each requirement in the
// unified framework is tagged with the schemes it satisfies, so evidence is
// gathered ONCE and counts toward every applicable audit ("prepare once,
// comply many"). Add a new scheme here, then tag the relevant requirements.
const AUDIT_SCHEME_TAGS = {
  red_tractor: { name: "Red Tractor",     short: "RT",    color: "#e11d48" },
  globalgap:   { name: "GLOBALG.A.P.",    short: "GG",    color: "#0891b2" },
  leaf:        { name: "LEAF Marque",     short: "LEAF",  color: "#16a34a" },
  sedex:       { name: "Sedex / SMETA",   short: "SMETA", color: "#8b5cf6" },
  ioa:         { name: "Irish Organic",   short: "IOA",   color: "#f59e0b" },
  seasonal:    { name: "Seasonal Worker", short: "SW",    color: "#3b82f6" },
};

// One unified compliance framework covering all schemes. Categories group
// related controls; `schemes` lists which audits each control satisfies and
// `auto` links it to live PeopleTrack data so it self-verifies.
const UNIFIED_FRAMEWORK = [
  { id: "mgmt", name: "Business & Management Systems", items: [
    { id: "registration", req: "Scheme registration & valid certificates held", guidance: "Current membership/certificates for each scheme audited.", schemes: ["red_tractor", "globalgap", "leaf", "sedex", "ioa"] },
    { id: "policies", req: "Documented policies & responsibilities assigned", guidance: "Written policies (quality, ethical, environmental) with named owners.", schemes: ["red_tractor", "globalgap", "leaf", "sedex", "ioa", "seasonal"] },
    { id: "records", req: "Document & record control kept for required period", guidance: "Records retained, version-controlled and retrievable on request.", schemes: ["red_tractor", "globalgap", "leaf", "sedex", "ioa"] },
    { id: "internal_audit", req: "Internal audit / self-assessment completed", guidance: "Documented internal review against the standard before the external audit.", schemes: ["red_tractor", "globalgap", "leaf", "sedex"] },
    { id: "traceability", req: "Traceability & mass-balance records", guidance: "Inputs to outputs traceable; quantities reconcile.", schemes: ["red_tractor", "globalgap", "leaf", "ioa"] },
    { id: "recall", req: "Product recall / withdrawal procedure tested", guidance: "Documented procedure with a recorded test/mock recall.", schemes: ["red_tractor", "globalgap", "leaf"] },
  ]},
  { id: "labour", name: "Worker Welfare & Labour Standards", items: [
    { id: "rtw", req: "Worker records & right-to-work documentation on file", guidance: "Each worker has a complete record with identity / right-to-work checks.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal", "leaf"], auto: "onboarding" },
    { id: "contracts", req: "Written terms of employment issued and signed", guidance: "All workers have signed contracts in a language they understand.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal"], auto: "contracts" },
    { id: "freely", req: "Employment is freely chosen (no forced/bonded labour)", guidance: "No withheld documents, deposits, or debt bondage.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "wages", req: "Wages meet legal minimum & payslips provided", guidance: "Pay at/above NMW/AWB; itemised payslips; no unlawful deductions.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "hours", req: "Working hours recorded & within limits; rest breaks", guidance: "Accurate time records; legal hours; rest days and breaks given.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "child", req: "No child or underage labour", guidance: "Age verification on file; young-worker risk assessments where relevant.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "discrim", req: "No discrimination; equal treatment", guidance: "Fair recruitment, pay and treatment regardless of protected characteristics.", schemes: ["globalgap", "sedex", "seasonal"] },
    { id: "foa", req: "Freedom of association respected", guidance: "Workers may join (or not) a union; an elected workers' representative (GRASP) raises concerns.", schemes: ["globalgap", "sedex", "seasonal"] },
    { id: "grievance", req: "Grievance & whistleblowing procedure", guidance: "Confidential route for workers to raise concerns, with records.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "labour_providers", req: "Licensed labour providers (GLAA) used & checked", guidance: "GLAA licence verified; agency/gangmaster workers documented.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
    { id: "accommodation", req: "Worker accommodation meets standards", guidance: "Where provided, accommodation is licensed, safe and fairly charged.", schemes: ["globalgap", "sedex", "seasonal", "red_tractor"] },
  ]},
  { id: "training", name: "Training & Competence", items: [
    { id: "induction", req: "Worker induction completed & recorded", guidance: "All workers inducted and have reviewed assigned SOPs.", schemes: ["red_tractor", "globalgap", "leaf", "sedex", "seasonal", "ioa"], auto: "sops" },
    { id: "role_training", req: "Role-specific & refresher training records", guidance: "Training matrix kept up to date with refreshers.", schemes: ["red_tractor", "globalgap", "leaf", "sedex"], auto: "sops" },
    { id: "operators", req: "Trained/certified operators for machinery & spraying", guidance: "PA certificates, forklift/telehandler tickets, etc. on file.", schemes: ["red_tractor", "globalgap", "leaf", "ioa"] },
  ]},
  { id: "hs", name: "Health & Safety", items: [
    { id: "hs_policy", req: "H&S policy and risk assessments current", guidance: "Written H&S policy and task/area risk assessments reviewed annually.", schemes: ["red_tractor", "globalgap", "leaf", "sedex", "seasonal"] },
    { id: "hs_training", req: "H&S training completed by all workers", guidance: "Workers trained on safety SOPs relevant to their role.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal"], auto: "sops" },
    { id: "first_aid", req: "First aid provision & accident records (RIDDOR)", guidance: "Trained first aiders, accident book maintained, RIDDOR awareness.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal"] },
    { id: "ppe", req: "PPE issued & machinery guarded", guidance: "PPE provided and recorded; guarding and safe operation in place.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal"] },
    { id: "welfare", req: "Welfare facilities (toilets, water, rest areas)", guidance: "Adequate, clean welfare facilities accessible to all workers.", schemes: ["red_tractor", "globalgap", "sedex", "seasonal"] },
  ]},
  { id: "hygiene", name: "Food Safety & Hygiene", items: [
    { id: "hyg_policy", req: "Hygiene policy, risk assessment & personal hygiene rules", guidance: "Documented hygiene risk assessment, rules, handwashing and illness reporting.", schemes: ["red_tractor", "globalgap", "leaf"] },
    { id: "harvest_hyg", req: "Harvest & packing hygiene controls", guidance: "Clean equipment, contamination controls, glass/plastic policy.", schemes: ["red_tractor", "globalgap", "leaf"] },
    { id: "water_test", req: "Water testing for irrigation / washing", guidance: "Risk assessment and microbiological testing of water sources.", schemes: ["red_tractor", "globalgap", "leaf"] },
    { id: "residue", req: "Produce residue (MRL) testing & analysis", guidance: "Risk-based residue sampling; results within MRLs; lab accreditation on file.", schemes: ["globalgap", "red_tractor", "leaf"] },
    { id: "pest", req: "Pest control programme", guidance: "Monitoring and control records for stores and packhouses.", schemes: ["red_tractor", "globalgap", "leaf"] },
  ]},
  { id: "crop", name: "Crop Protection & Inputs", items: [
    { id: "ppp_store", req: "Pesticide / PPP secure storage & inventory", guidance: "Locked, bunded store; up-to-date chemical inventory.", schemes: ["red_tractor", "globalgap", "leaf", "ioa"] },
    { id: "spray_records", req: "Spray application records & LERAPs", guidance: "Records of product, rate, date, operator, buffer zones.", schemes: ["red_tractor", "globalgap", "leaf"] },
    { id: "sprayer_test", req: "Sprayer calibration & testing (NSTS)", guidance: "Calibration records and valid NSTS test certificate.", schemes: ["red_tractor", "globalgap", "leaf"] },
    { id: "ipm", req: "Integrated Pest Management (IPM) records", guidance: "Evidence of prevention, monitoring and intervention decisions.", schemes: ["globalgap", "leaf", "red_tractor"] },
    { id: "nutrient", req: "Fertiliser / nutrient management plan", guidance: "Nutrient plan and application records; NVZ compliance if applicable.", schemes: ["red_tractor", "globalgap", "leaf", "ioa"] },
    { id: "organic_inputs", req: "Only approved (organic) inputs used", guidance: "All inputs permitted under the organic standard, with proof.", schemes: ["ioa"] },
  ]},
  { id: "env", name: "Environment & Sustainability", items: [
    { id: "waste", req: "Waste management & disposal records", guidance: "Waste segregated; licensed carriers; transfer notes kept.", schemes: ["leaf", "globalgap", "sedex", "ioa", "red_tractor"] },
    { id: "water_energy", req: "Water & energy use management plan", guidance: "Monitoring and reduction measures for water and energy.", schemes: ["leaf", "globalgap", "sedex"] },
    { id: "ifm", req: "Integrated Farm Management / biodiversity plan", guidance: "IFM/conservation plan covering soil, landscape and biodiversity.", schemes: ["leaf", "globalgap"] },
    { id: "pollution", req: "Pollution prevention (fuel, slurry, runoff)", guidance: "Bunded fuel, slurry storage, runoff controls in place.", schemes: ["leaf", "globalgap", "red_tractor", "ioa"] },
  ]},
  { id: "organic", name: "Organic Integrity", items: [
    { id: "org_cert", req: "Valid organic certification & licence", guidance: "Current IOA licence and certificate for all organic land/products.", schemes: ["ioa"] },
    { id: "no_prohibited", req: "No prohibited substances; buffer zones maintained", guidance: "No banned inputs; buffer zones from conventional land documented.", schemes: ["ioa"] },
    { id: "separation", req: "Separation & segregation of organic / non-organic", guidance: "Clear separation in storage, handling and records.", schemes: ["ioa"] },
    { id: "org_trail", req: "Organic audit trail & mass balance", guidance: "Input/output reconciliation proving organic status throughout.", schemes: ["ioa"] },
  ]},
  { id: "ethics", name: "Business Ethics", items: [
    { id: "bribery", req: "Anti-bribery & corruption policy", guidance: "Policy communicated; gifts/hospitality controls in place.", schemes: ["sedex"] },
    { id: "due_diligence", req: "Ethical trading / supply-chain due diligence", guidance: "Suppliers assessed for labour and ethical risks.", schemes: ["sedex"] },
  ]},
];

// Build a fresh audit item-list from the unified framework.
function buildAuditItems() {
  const out = [];
  UNIFIED_FRAMEWORK.forEach(cat => {
    cat.items.forEach(it => {
      out.push({
        id: `${cat.id}_${it.id}`, section: cat.id, sectionName: cat.name,
        req: it.req, guidance: it.guidance || "", auto: it.auto || null,
        schemes: it.schemes || [], status: "not_started", notes: "", evidence: [],
      });
    });
  });
  return out;
}

// ── OneDrive evidence folders ──
// Each requirement maps to a dedicated OneDrive folder under this base, so the
// "Evidence folder" button on a requirement opens exactly the right place to
// file (or read) its documents. The folder tree is created once in OneDrive
// (see Create-Audit-Evidence-Folders.bat); names here must match it exactly.
const AUDIT_EVIDENCE_BASE = "https://mcardlemarketingltd-my.sharepoint.com/personal/admin_mcardlemarketingltd_onmicrosoft_com/Documents/Audit Records/Audit Evidence";
const AUDIT_FOLDER = {
  mgmt_registration: "01 Business & Management Systems/01 Scheme registration & certificates",
  mgmt_policies: "01 Business & Management Systems/02 Policies",
  mgmt_records: "01 Business & Management Systems/03 Document & record control",
  mgmt_internal_audit: "01 Business & Management Systems/04 Internal audit",
  mgmt_traceability: "01 Business & Management Systems/05 Traceability & mass balance",
  mgmt_recall: "01 Business & Management Systems/06 Product recall",
  labour_rtw: "02 Worker Welfare & Labour/01 Right to work",
  labour_contracts: "02 Worker Welfare & Labour/02 Contracts",
  labour_freely: "02 Worker Welfare & Labour/03 Freely chosen employment",
  labour_wages: "02 Worker Welfare & Labour/04 Wages & payslips",
  labour_hours: "02 Worker Welfare & Labour/05 Working hours",
  labour_child: "02 Worker Welfare & Labour/06 No child labour",
  labour_discrim: "02 Worker Welfare & Labour/07 No discrimination",
  labour_foa: "02 Worker Welfare & Labour/08 Freedom of association",
  labour_grievance: "02 Worker Welfare & Labour/09 Grievance & whistleblowing",
  labour_labour_providers: "02 Worker Welfare & Labour/10 Labour providers (GLAA)",
  labour_accommodation: "02 Worker Welfare & Labour/11 Accommodation",
  training_induction: "03 Training & Competence/01 Induction",
  training_role_training: "03 Training & Competence/02 Role & refresher training",
  training_operators: "03 Training & Competence/03 Operator certificates",
  hs_hs_policy: "04 Health & Safety/01 H&S policy & risk assessments",
  hs_hs_training: "04 Health & Safety/02 H&S training",
  hs_first_aid: "04 Health & Safety/03 First aid & accidents",
  hs_ppe: "04 Health & Safety/04 PPE & machinery",
  hs_welfare: "04 Health & Safety/05 Welfare facilities",
  hygiene_hyg_policy: "05 Food Safety & Hygiene/01 Hygiene policy",
  hygiene_harvest_hyg: "05 Food Safety & Hygiene/02 Harvest & packing hygiene",
  hygiene_water_test: "05 Food Safety & Hygiene/03 Water testing",
  hygiene_residue: "05 Food Safety & Hygiene/04 Residue (MRL) testing",
  hygiene_pest: "05 Food Safety & Hygiene/05 Pest control",
  crop_ppp_store: "06 Crop Protection & Inputs/01 Pesticide storage & inventory",
  crop_spray_records: "06 Crop Protection & Inputs/02 Spray records",
  crop_sprayer_test: "06 Crop Protection & Inputs/03 Sprayer calibration (NSTS)",
  crop_ipm: "06 Crop Protection & Inputs/04 IPM",
  crop_nutrient: "06 Crop Protection & Inputs/05 Nutrient management",
  crop_organic_inputs: "06 Crop Protection & Inputs/06 Approved organic inputs",
  env_waste: "07 Environment & Sustainability/01 Waste management",
  env_water_energy: "07 Environment & Sustainability/02 Water & energy",
  env_ifm: "07 Environment & Sustainability/03 IFM & biodiversity",
  env_pollution: "07 Environment & Sustainability/04 Pollution prevention",
  organic_org_cert: "08 Organic Integrity/01 Organic certification",
  organic_no_prohibited: "08 Organic Integrity/02 No prohibited substances",
  organic_separation: "08 Organic Integrity/03 Separation & segregation",
  organic_org_trail: "08 Organic Integrity/04 Organic audit trail",
  ethics_bribery: "09 Business Ethics/01 Anti-bribery",
  ethics_due_diligence: "09 Business Ethics/02 Supply-chain due diligence",
};
const auditFolderUrl = (itemId) => AUDIT_FOLDER[itemId] ? encodeURI(`${AUDIT_EVIDENCE_BASE}/${AUDIT_FOLDER[itemId]}`) : null;

// Live evaluation of an `auto` item against current worker/document data.
// Returns { status, detail, metric } or null when there is nothing to verify.
function autoEvaluateAudit(auto, emps, docs, obSubs) {
  const active = (emps || []).filter(e => !e.archived);
  if (!active.length) return { status: "attention", detail: "No active workers on record.", metric: "0/0" };
  if (auto === "contracts") {
    const contracts = (docs || []).filter(d => d.type === "contract");
    if (!contracts.length) return { status: "in_progress", detail: "No contracts have been set up yet.", metric: "0/0" };
    const fully = active.filter(e => contracts
      .filter(c => c.assignedTo?.includes("all") || c.assignedTo?.includes(e.id))
      .every(c => { const chk = e.docChecks[c.id]; return chk && (chk.status === "signed" || chk.sig || chk.status === undefined); }));
    const ok = fully.length === active.length;
    return { status: ok ? "ready" : "attention", metric: `${fully.length}/${active.length}`,
      detail: `${fully.length} of ${active.length} active workers have signed all assigned contracts.` };
  }
  if (auto === "sops") {
    const sops = (docs || []).filter(d => d.type === "sop");
    if (!sops.length) return { status: "in_progress", detail: "No SOPs / training documents set up yet.", metric: "0/0" };
    const fully = active.filter(e => sops
      .filter(s => s.assignedTo?.includes("all") || s.assignedTo?.includes(e.id))
      .every(s => !!e.docChecks[s.id]));
    const ok = fully.length === active.length;
    return { status: ok ? "ready" : "attention", metric: `${fully.length}/${active.length}`,
      detail: `${fully.length} of ${active.length} active workers have reviewed all assigned SOPs / training.` };
  }
  if (auto === "onboarding") {
    const withRecord = active.filter(e => (obSubs || []).some(s => s.employee_id === e.id));
    const flagged = (obSubs || []).filter(s => s.status === "flagged").length;
    if (!withRecord.length) return { status: "in_progress", detail: "No onboarding records captured yet.", metric: `0/${active.length}` };
    const ok = withRecord.length === active.length && flagged === 0;
    return { status: ok ? "ready" : "attention", metric: `${withRecord.length}/${active.length}`,
      detail: `${withRecord.length} of ${active.length} workers have onboarding records${flagged ? ` · ${flagged} flagged for review` : ""}.` };
  }
  return null;
}

// Effective status of an item: auto items reflect live data unless marked N/A.
function auditItemStatus(item, ctx) {
  if (item.status === "na") return "na";
  if (item.auto) {
    const ev = autoEvaluateAudit(item.auto, ctx.emps, ctx.docs, ctx.obSubs);
    if (ev) return ev.status;
  }
  return item.status || "not_started";
}

function auditProgress(audit, ctx) {
  const items = audit.items || [];
  const counted = items.filter(i => auditItemStatus(i, ctx) !== "na");
  if (!counted.length) return 0;
  const ready = counted.filter(i => auditItemStatus(i, ctx) === "ready").length;
  return Math.round((ready / counted.length) * 100);
}

// Readiness for a single scheme = ready % across only that scheme's items.
function auditSchemeProgress(audit, schemeKey, ctx) {
  const items = (audit.items || []).filter(i => (i.schemes || []).includes(schemeKey));
  const counted = items.filter(i => auditItemStatus(i, ctx) !== "na");
  if (!counted.length) return null;
  const ready = counted.filter(i => auditItemStatus(i, ctx) === "ready").length;
  return { pct: Math.round((ready / counted.length) * 100), ready, total: counted.length };
}

// Export an audit as a multi-sheet "audit pack" workbook for the auditor.
// `scope` is "all" or a scheme key, in which case only that scheme's items export.
async function exportAuditPack(audit, ctx, emps, docs, scope = "all") {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const scopeName = scope === "all" ? "All schemes" : (AUDIT_SCHEME_TAGS[scope]?.name || scope);
  const items = (audit.items || []).filter(i => scope === "all" || (i.schemes || []).includes(scope));
  const counts = AUDIT_STAT_ORDER.reduce((m, k) => { m[k] = 0; return m; }, {});
  items.forEach(i => { counts[auditItemStatus(i, ctx)] = (counts[auditItemStatus(i, ctx)] || 0) + 1; });
  const readyCount = items.filter(i => auditItemStatus(i, ctx) === "ready").length;
  const countedCount = items.filter(i => auditItemStatus(i, ctx) !== "na").length;
  const summary = [
    { Field: "Audit Title", Value: audit.title },
    { Field: "Scope", Value: scopeName },
    { Field: "Audit Date", Value: audit.auditDate || "Not scheduled" },
    { Field: "Readiness", Value: `${countedCount ? Math.round((readyCount / countedCount) * 100) : 0}%` },
    { Field: "Items Ready", Value: counts.ready || 0 },
    { Field: "Items In Progress", Value: counts.in_progress || 0 },
    { Field: "Items Not Started", Value: counts.not_started || 0 },
    { Field: "Items Needing Attention", Value: counts.attention || 0 },
    { Field: "Items N/A", Value: counts.na || 0 },
    { Field: "Pack Generated", Value: nowDateTime() },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Summary");

  // Per-scheme coverage overview (only meaningful for a full export).
  if (scope === "all") {
    const cov = Object.entries(AUDIT_SCHEME_TAGS).map(([k, s]) => {
      const p = auditSchemeProgress(audit, k, ctx);
      return { Scheme: s.name, "Requirements": p ? p.total : 0, "Ready": p ? p.ready : 0, "Readiness": p ? `${p.pct}%` : "—" };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cov), "Scheme Coverage");
  }

  const checklist = items.map(i => {
    const ev = i.auto ? autoEvaluateAudit(i.auto, ctx.emps, ctx.docs, ctx.obSubs) : null;
    const evList = (i.evidence || []).map(e => e.type === "link" ? `${e.label || "Link"}: ${e.url}` : e.text).filter(Boolean);
    if (ev) evList.unshift(`Auto-verified (${ev.metric}): ${ev.detail}`);
    return {
      Category: i.sectionName, Requirement: i.req,
      "Applies To": (i.schemes || []).map(k => AUDIT_SCHEME_TAGS[k]?.name || k).join(", "),
      Status: (AUDIT_STAT[auditItemStatus(i, ctx)] || {}).label || "",
      "Auto-linked": i.auto ? "Yes" : "",
      Evidence: evList.join("  |  ") || "—",
      Notes: i.notes || "",
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(checklist.length ? checklist : [{ Note: "No items" }]), "Checklist");

  const active = emps.filter(e => !e.archived);
  const workerRows = active.map(e => {
    const contracts = docs.filter(d => (d.type === "contract") && (d.assignedTo?.includes("all") || d.assignedTo?.includes(e.id)));
    const sops = docs.filter(d => (d.type === "sop") && (d.assignedTo?.includes("all") || d.assignedTo?.includes(e.id)));
    const ob = (ctx.obSubs || []).some(s => s.employee_id === e.id);
    return {
      Worker: e.name, Role: e.role, Start: e.startDate || "",
      "Contracts Signed": `${contracts.filter(c => e.docChecks[c.id]).length}/${contracts.length}`,
      "SOPs / Training Reviewed": `${sops.filter(s => e.docChecks[s.id]).length}/${sops.length}`,
      "Onboarding Record": ob ? "Yes" : "No",
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(workerRows.length ? workerRows : [{ Note: "No active workers" }]), "Worker Evidence");

  const safe = `${audit.title || "Audit"}_${scope === "all" ? "All" : (AUDIT_SCHEME_TAGS[scope]?.short || scope)}`.replace(/[^a-z0-9]+/gi, "_");
  XLSX.writeFile(wb, `AuditPack_${safe}_${todayDate()}.xlsx`);
}

// ══════════════ COMPLIANCE PDF REPORT ══════════════
// Per-employee compliance status: onboarding forms, contracts, training/SOPs
// and right to work (share code etc.). Ticks / crosses are drawn as vector
// shapes so they print cleanly. jsPDF is loaded on demand like xlsx.
// Status values: "ok" (tick), "no" (cross), "pending" (amber), "na" (dash).
function complianceFor(emp, docs, obDocs, obSubs) {
  const worst = (list) => !list.length ? "na" : list.every(x => x.s === "ok") ? "ok" : list.some(x => x.s === "no") ? "no" : "pending";
  const fmtD = (v) => { if (!v) return ""; const d = new Date(String(v).length <= 10 ? v + "T00:00:00" : v); return isNaN(d) ? String(v) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };
  // Onboarding forms that apply to this person
  const onboarding = (obDocs || []).filter(d => obDocAppliesTo(d, emp.id)).map(d => {
    const sub = (obSubs || []).find(x => x.employee_id === emp.id && x.document_id === d.id);
    if (!sub) return { name: d.title, s: "no", note: "Not submitted" };
    if (sub.status === "approved") return { name: d.title, s: "ok", note: "Approved " + fmtD(sub.reviewed_at || sub.submitted_at) };
    if (sub.status === "rejected") return { name: d.title, s: "no", note: "Rejected - needs redoing" };
    if (sub.status === "flagged") return { name: d.title, s: "pending", note: "Flagged - awaiting manager review" };
    return { name: d.title, s: "pending", note: "Submitted " + fmtD(sub.submitted_at) + " - awaiting approval" };
  });
  const assigned = (type) => (docs || []).filter(d => d.type === type && (d.assignedTo?.includes("all") || d.assignedTo?.includes(emp.id)));
  const contracts = assigned("contract").map(d => {
    const c = emp.docChecks?.[d.id];
    if (!c) return { name: d.name, s: "no", note: "Not signed" };
    if (c.status === "opened") return { name: d.name, s: "pending", note: "Opened " + (c.dateTime || c.date || "") + " - not signed" };
    return { name: d.name, s: "ok", note: "Signed " + (c.signedConfirmedAt || c.dateTime || c.date || "") };
  });
  const training = assigned("sop").map(d => {
    const c = emp.docChecks?.[d.id];
    if (!c) return { name: d.name, s: "no", note: "Not completed" };
    const rs = getReviewStatus(c, d.reviewMonths || 12);
    if (rs === "overdue") return { name: d.name, s: "no", note: "Refresher overdue - last done " + (c.dateTime || c.date) };
    return { name: d.name, s: "ok", note: "Completed " + (c.dateTime || c.date) + (rs === "due_soon" ? " (refresher due soon)" : "") };
  });
  // Right to work
  let review = { name: "Review / expiry date", s: "na", note: "None recorded" };
  if (emp.rtwReviewDate) {
    const days = Math.round((new Date(emp.rtwReviewDate + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
    review = { name: "Review / expiry date", s: days < 0 ? "no" : days <= 30 ? "pending" : "ok", note: fmtD(emp.rtwReviewDate) + (days < 0 ? " - OVERDUE" : days <= 30 ? ` - due in ${days} day${days === 1 ? "" : "s"}` : "") };
  }
  const rtw = [
    { name: "Proof type", s: emp.rtwProofType ? "ok" : "no", note: emp.rtwProofType || "Not recorded" },
    (emp.rtwProofNotes || !emp.rtwProofType || emp.rtwProofType === "Share code")
      ? { name: "Share code / RTW notes", s: emp.rtwProofNotes ? "ok" : "no", note: emp.rtwProofNotes || "Not recorded" }
      : { name: "Share code / RTW notes", s: "na", note: `Not needed (${emp.rtwProofType})` },
    { name: "RTW document on file", s: emp.rtwProofFilePath ? "ok" : "no", note: emp.rtwProofFilePath ? "Uploaded" : "No document uploaded" },
    review,
  ];
  const rtwUsed = rtw.filter(r => r.s !== "na");
  const cats = { onboarding: worst(onboarding), contracts: worst(contracts), training: worst(training), rtw: worst(rtwUsed) };
  const used = Object.values(cats).filter(v => v !== "na");
  const overall = !used.length ? "na" : used.every(v => v === "ok") ? "ok" : used.some(v => v === "no") ? "no" : "pending";
  const count = (l) => l.length ? `${l.filter(x => x.s === "ok").length}/${l.length}` : "";
  return { onboarding, contracts, training, rtw, cats, overall, counts: { onboarding: count(onboarding), contracts: count(contracts), training: count(training), rtw: count(rtwUsed) } };
}

async function exportCompliancePDF(emps, docs, obDocs, obSubs, single = false) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const list = [...emps].sort((a, b) => a.name.localeCompare(b.name));
  const companies = {};
  try { const { data } = await supabase.from("companies").select("id, name"); (data || []).forEach(c => { companies[c.id] = c.name; }); } catch { /* optional */ }
  const rows = list.map(e => ({ e, r: complianceFor(e, docs, obDocs, obSubs) }));
  const COL = { ok: [22, 163, 74], no: [220, 38, 38], pending: [217, 119, 6], na: [160, 160, 160] };
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const icon = (doc, s, x, y, r = 2.1) => {
    if (s === "na") { doc.setDrawColor(...COL.na); doc.setLineWidth(0.5); doc.line(x - r * 0.7, y, x + r * 0.7, y); return; }
    doc.setFillColor(...COL[s]); doc.circle(x, y, r, "F");
    doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.55); doc.setLineCap("round");
    if (s === "ok") { doc.line(x - r * 0.5, y + r * 0.02, x - r * 0.12, y + r * 0.42); doc.line(x - r * 0.12, y + r * 0.42, x + r * 0.55, y - r * 0.4); }
    else if (s === "no") { const k = r * 0.42; doc.line(x - k, y - k, x + k, y + k); doc.line(x - k, y + k, x + k, y - k); }
    else { doc.line(x - r * 0.45, y, x + r * 0.45, y); }
  };
  const iconCell = (data, doc) => {
    const raw = data.cell.raw; const cy = data.cell.y + data.cell.height / 2;
    const cx = data.cell.x + data.cell.width / 2 - (raw.label ? 4 : 0);
    icon(doc, raw.s, cx, cy);
    if (raw.label) { doc.setFontSize(7.5); doc.setTextColor(90, 90, 90); doc.text(raw.label, cx + 3.4, cy + 1); }
  };
  const legend = (doc, x, y) => {
    doc.setFontSize(8); doc.setTextColor(80, 80, 80);
    [["ok", "Complete"], ["pending", "Waiting / due soon"], ["no", "Missing / overdue"], ["na", "Not applicable"]].forEach(([s, l]) => { icon(doc, s, x + 2, y - 1); doc.text(l, x + 5.5, y); x += doc.getTextWidth(l) + 13; });
  };
  const header = (doc, title, sub) => {
    const w = doc.internal.pageSize.getWidth();
    doc.setFillColor(20, 23, 31); doc.rect(0, 0, w, 18, "F");
    doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text(title, 12, 11.5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(190, 195, 210); doc.text(sub, w - 12, 11.5, { align: "right" });
    doc.setTextColor(30, 30, 30);
  };

  const doc = new jsPDF({ orientation: single ? "portrait" : "landscape", unit: "mm", format: "a4" });
  // ── Summary page(s): one line per employee ──
  if (!single) {
    header(doc, "Staff Compliance Report", `Generated ${today} · ${rows.length} active staff`);
    const tot = (k) => rows.filter(x => x.r.overall === k).length;
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    doc.text(`${tot("ok")} fully compliant   ·   ${tot("pending")} waiting on approval / due soon   ·   ${tot("no")} with missing items`, 12, 26);
    doc.setFont("helvetica", "normal"); legend(doc, 12, 32);
    const S = (s, label) => ({ content: "", s, label });
    autoTable(doc, {
      startY: 36, margin: { left: 10, right: 10, bottom: 14 }, rowPageBreak: "avoid",
      head: [["Employee", "Role", "Company", "Start", "Onboarding", "Contracts", "Training", "Right to work", "RTW review", "Overall"]],
      body: rows.map(({ e, r }) => [e.name, roleLabel(e.role), companies[e.companyId] || "", e.startDate || "", S(r.cats.onboarding, r.counts.onboarding), S(r.cats.contracts, r.counts.contracts), S(r.cats.training, r.counts.training), S(r.cats.rtw, r.counts.rtw), r.rtw[3].s === "na" ? "-" : r.rtw[3].note.replace(" - ", "\n"), S(r.overall, "")]),
      styles: { fontSize: 8.5, cellPadding: 2.2, valign: "middle", lineColor: [225, 225, 230], lineWidth: 0.2 },
      headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: "bold", halign: "center" },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 44 }, 1: { cellWidth: 26 }, 2: { cellWidth: 34 }, 3: { cellWidth: 22 }, 4: { cellWidth: 25 }, 5: { cellWidth: 23 }, 6: { cellWidth: 23 }, 7: { cellWidth: 25 }, 8: { cellWidth: 30, fontSize: 7.5 }, 9: { cellWidth: 18 } },
      alternateRowStyles: { fillColor: [247, 248, 251] },
      didParseCell: (data) => {
        if (data.section === "head" && data.column.index < 4) data.cell.styles.halign = "left";
        if (data.section === "body" && data.column.index === 8 && /OVERDUE/.test(String(data.cell.raw || ""))) data.cell.styles.textColor = COL.no;
      },
      didDrawCell: (data) => { if (data.section === "body" && data.cell.raw && data.cell.raw.s) iconCell(data, doc); },
    });
  }
  // ── One page per employee ──
  rows.forEach(({ e, r }, i) => {
    if (!single || i > 0) doc.addPage("a4", "portrait");
    header(doc, e.name, `Compliance record · ${today}`);
    const w = doc.internal.pageSize.getWidth();
    doc.setFontSize(9); doc.setTextColor(90, 90, 90);
    const facts = [roleLabel(e.role), companies[e.companyId], e.employmentType && e.employmentType !== "permanent" ? e.employmentType[0].toUpperCase() + e.employmentType.slice(1) : null, e.startDate ? "Started " + e.startDate : null, e.nationality ? "Nationality: " + e.nationality : null].filter(Boolean).join("   ·   ");
    const factLines = doc.splitTextToSize(facts, w - 82);
    doc.text(factLines, 12, 25);
    icon(doc, r.overall, w - 50, 24.2, 2.6);
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(...COL[r.overall]);
    doc.text(r.overall === "ok" ? "Fully compliant" : r.overall === "pending" ? "Waiting / due soon" : r.overall === "no" ? "Items missing" : "Nothing assigned", w - 46, 25.6);
    doc.setFont("helvetica", "normal"); doc.setTextColor(30, 30, 30);
    let y = 31 + (factLines.length - 1) * 4;
    const section = (title, items, emptyText) => {
      autoTable(doc, {
        startY: y, margin: { left: 12, right: 12, bottom: 14 }, rowPageBreak: "avoid",
        head: [[{ content: title, colSpan: 3 }]],
        body: items.length ? items.map(it => [{ content: "", s: it.s }, it.name, it.note]) : [[{ content: "", s: "na" }, emptyText, ""]],
        styles: { fontSize: 8.5, cellPadding: 1.9, valign: "middle", lineColor: [230, 230, 235], lineWidth: 0.15 },
        headStyles: { fillColor: [236, 239, 245], textColor: [30, 30, 30], fontStyle: "bold", fontSize: 9.5 },
        columnStyles: { 0: { cellWidth: 9 }, 1: { cellWidth: 98 }, 2: { textColor: [90, 90, 90] } },
        didParseCell: (data) => { if (data.section === "body" && data.column.index === 2 && /OVERDUE|Rejected|^Not |No document|overdue/.test(String(data.cell.raw || ""))) data.cell.styles.textColor = COL.no; },
        didDrawCell: (data) => { if (data.section === "body" && data.column.index === 0 && data.cell.raw?.s) iconCell(data, doc); },
      });
      y = doc.lastAutoTable.finalY + 5;
    };
    section(`Right to work  (${r.counts.rtw || "-"})`, r.rtw, "");
    section(`Onboarding forms  (${r.counts.onboarding || "none assigned"})`, r.onboarding, "No onboarding forms apply");
    section(`Contracts  (${r.counts.contracts || "none assigned"})`, r.contracts, "No contracts assigned");
    section(`Training & SOPs  (${r.counts.training || "none assigned"})`, r.training, "No training assigned");
  });
  // Footer on every page
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight();
    doc.setFontSize(7.5); doc.setTextColor(150, 150, 150);
    doc.text("PeopleTrack · Confidential - contains personal data", 12, ph - 6);
    doc.text(`Page ${i} of ${n}`, pw - 12, ph - 6, { align: "right" });
  }
  doc.save(single ? `Compliance_${list[0].name.replace(/[^a-zA-Z0-9]+/g, "_")}_${todayDate()}.pdf` : `Compliance_Report_${todayDate()}.pdf`);
}

// Document progress export - shows what's done and outstanding
async function exportDocProgress(emps, docs) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  // Sheet 1: Full status matrix
  const rows = emps.map(emp => {
    const row = { Employee: emp.name, Role: roleLabel(emp.role) };
    docs.forEach(d => {
      const assigned = d.assignedTo?.includes("all") || d.assignedTo?.includes(emp.id);
      if (!assigned) { row[d.name] = "Not Assigned"; return; }
      const chk = emp.docChecks[d.id];
      if (!chk) { row[d.name] = "OUTSTANDING"; return; }
      if (d.type === "contract") {
        row[d.name] = chk.status === "signed" ? `SIGNED ${chk.signedConfirmedAt || chk.dateTime || chk.date}` : chk.status === "opened" ? `OPENED ${chk.dateTime || chk.date} - Awaiting signature` : `Completed ${chk.dateTime || chk.date}`;
      } else {
        const rs = getReviewStatus(chk, d.reviewMonths || 12);
        row[d.name] = rs === "overdue" ? `OVERDUE - Last reviewed ${chk.dateTime || chk.date}` : rs === "due_soon" ? `DUE SOON - Last reviewed ${chk.dateTime || chk.date}` : `Reviewed ${chk.dateTime || chk.date}`;
      }
    });
    return row;
  });
  const ws1 = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws1, "Document Status");

  // Sheet 2: Outstanding items only
  const outstanding = [];
  emps.forEach(emp => {
    docs.forEach(d => {
      const assigned = d.assignedTo?.includes("all") || d.assignedTo?.includes(emp.id);
      if (!assigned) return;
      const chk = emp.docChecks[d.id];
      let issue = null;
      if (!chk) { issue = "Not completed"; }
      else if (d.type === "contract" && chk.status !== "signed") { issue = "Opened but not signed"; }
      else if (d.type === "sop") {
        const rs = getReviewStatus(chk, d.reviewMonths || 12);
        if (rs === "overdue") issue = "Review overdue";
        else if (rs === "due_soon") issue = "Review due soon";
      }
      if (issue) outstanding.push({ Employee: emp.name, Role: roleLabel(emp.role), Document: d.name, Type: d.type.toUpperCase(), Issue: issue, "Last Action": chk ? (chk.dateTime || chk.date) : "Never" });
    });
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(outstanding.length ? outstanding : [{ Note: "All documents completed and up to date" }]), "Outstanding Items");

  XLSX.writeFile(wb, `Document_Progress_${todayDate()}.xlsx`);
}

// ── Translations ──
const T = {
  en:{appName:"PeopleTrack",managerView:"Manager View",signIn:"Sign In",pinPlaceholder:"PIN",pinPrompt:"Enter your PIN to sign in",pinError:"PIN not recognised.",demoPins:"Demo PINs",manager:"Manager",employees:"Employees",employee:"Employee",dashboard:"Dashboard",documents:"Documents",signOut:"Sign Out",dashDesc:"Team performance and document compliance overview",avgPickRate:"Avg Pick Rate",avgDocCompliance:"Avg Doc Compliance",fullyCompliant:"Fully Compliant",needsAttention:"Needs Attention",teamOverview:"Team Overview",role:"Role",pickRate:"Pick Rate",trend:"Trend",docProgress:"Document Progress",status:"Status",excellent:"Excellent",attention:"Attention",inProgress:"In Progress",search:"Search...",add:"+ Add",addEmployee:"Add Employee",fullName:"Full Name",pinForSignIn:"PIN (for sign-in)",cancel:"Cancel",teamMembers:"team members",docManageDesc:"Manage SOPs and contracts",addDocument:"+ Add Document",docName:"Document Name",linkToDoc:"Link to Document (optional)",linkHint:"Google Drive, SharePoint, or Dropbox link",type:"Type",sop:"SOP",contract:"Contract",sops:"Standard Operating Procedures",contracts:"Contracts",remove:"Remove",removeEmployee:"Remove Employee",signed:"signed",backToEmployees:"← Back",pickRateHistory:"Pick Rate History",weeklyTracking:"Weekly tracking with targets",addWeek:"+ Add Week",week:"Week",rate:"Rate",target:"Target",addPickRate:"Add Pick Rate",weekEnding:"Week Ending",weekNumber:"Week Number (1–26+)",pickRate0100:"Pick Rate (kg/hr)",sopsDocs:"SOPs",contractsDocs:"Contracts",managerNotes:"Shared Notes",privateNotes:"Private Notes",notesPlaceholder:"Visible to employee...",privateNotesPlaceholder:"Only you can see...",welcome:"Welcome",latestPickRate:"Latest Pick Rate",pickRateTrend:"Pick Rate Trend",yourDocStatus:"Your document review status",reviewSign:"Sign Contract",viewDoc:"View Doc",viewSig:"View Sig",signBelow:"Draw your signature below",clear:"Clear",confirmSign:"Confirm & Sign",signHere:"Sign here",signature:"Signature",close:"Close",needData:"Need at least 2 weeks of data.",language:"Language",reviewed:"Reviewed",startDate:"Start Date",aboveTarget:"Above Target",belowTarget:"Below Target",targetLine:"Target",wk:"Wk",assignDocs:"Assign",assignedDocs:"Assigned Documents",allEmployees:"All Employees",noDocsAssigned:"No documents assigned",notesFromManager:"Notes from your manager",exportExcel:"Export Report",confirmReview:"I have reviewed and understood this document",markReviewed:"Mark as Reviewed",reviewedAt:"Reviewed",typeName:"Type your full name",downloadCert:"Download Certificate",contractText:"Contract Text",contractTextHint:"Employees must scroll through this before signing",scrollToBottom:"Please scroll to the bottom to continue",readConfirm:"I confirm that I have read, understood, and agree to the terms",declaration:"I confirm that I have read, understood, and agree to the terms of this document. I have scrolled through and reviewed the full contract text. I understand that by typing my name and providing my signature, I am acknowledging my agreement.",translationDisclaimer:"This is a translation for your understanding. The English version is the authoritative document.",translating:"Translating...",scrollReminder:"↓ Scroll down to read the full document",loading:"Loading..."},
  bg:{appName:"PeopleTrack",managerView:"Мениджър",signIn:"Вход",pinPlaceholder:"ПИН",pinPrompt:"Въведете вашия ПИН",pinError:"ПИН не е разпознат.",demoPins:"Демо ПИН",manager:"Мениджър",employees:"Служители",employee:"Служител",dashboard:"Табло",documents:"Документи",signOut:"Изход",dashDesc:"Преглед на ефективност",avgPickRate:"Средна норма",avgDocCompliance:"Съответствие",fullyCompliant:"Напълно съответстващи",needsAttention:"Внимание",teamOverview:"Преглед",role:"Роля",pickRate:"Норма",trend:"Тенденция",docProgress:"Документи",status:"Статус",excellent:"Отличен",attention:"Внимание",inProgress:"В процес",search:"Търсене...",add:"+ Добави",addEmployee:"Добави служител",fullName:"Пълно име",pinForSignIn:"ПИН",cancel:"Отказ",teamMembers:"членове",docManageDesc:"Управление на документи",addDocument:"+ Добави",docName:"Име",linkToDoc:"Линк",linkHint:"Google Drive, SharePoint или Dropbox",type:"Тип",sop:"СОП",contract:"Договор",sops:"Стандартни процедури",contracts:"Договори",remove:"Премахни",removeEmployee:"Премахни",signed:"подписани",backToEmployees:"← Назад",pickRateHistory:"История",weeklyTracking:"Седмично проследяване",addWeek:"+ Седмица",week:"Седмица",rate:"Норма",target:"Цел",addPickRate:"Добави",weekEnding:"Край на седмицата",weekNumber:"Номер (1–26+)",pickRate0100:"Норма (кг/ч)",sopsDocs:"СОП",contractsDocs:"Договори",managerNotes:"Споделени бележки",privateNotes:"Лични бележки",notesPlaceholder:"За служителя...",privateNotesPlaceholder:"Само вие виждате...",welcome:"Добре дошли",latestPickRate:"Последна норма",pickRateTrend:"Тенденция",yourDocStatus:"Статус на документи",reviewSign:"Подпиши",viewDoc:"Виж",viewSig:"Подпис",signBelow:"Подпишете се",clear:"Изчисти",confirmSign:"Потвърди",signHere:"Подпис тук",signature:"Подпис",close:"Затвори",needData:"Необходими са 2 седмици.",language:"Език",reviewed:"Прегледан",startDate:"Начало",aboveTarget:"Над целта",belowTarget:"Под целта",targetLine:"Цел",wk:"Сд",assignDocs:"Задай",assignedDocs:"Зададени",allEmployees:"Всички",noDocsAssigned:"Няма документи",notesFromManager:"Бележки от мениджъра",exportExcel:"Експорт",confirmReview:"Прочетох и разбрах",markReviewed:"Маркирай",reviewedAt:"Прегледан",typeName:"Въведете името си",downloadCert:"Изтегли сертификат",contractText:"Текст на договора",contractTextHint:"Служителите трябва да превъртят до края",scrollToBottom:"Превъртете до края за да продължите",readConfirm:"Потвърждавам, че съм прочел, разбрал и съм съгласен",declaration:"Потвърждавам, че съм прочел, разбрал и съм съгласен с условията на този документ.",translationDisclaimer:"Това е превод за ваше разбиране. Английската версия е официалният документ.",translating:"Превеждане...",scrollReminder:"↓ Превъртете надолу",loading:"Зареждане..."},
  kk:{appName:"PeopleTrack",managerView:"Менеджер",signIn:"Кіру",pinPlaceholder:"ПИН",pinPrompt:"ПИН енгізіңіз",pinError:"ПИН танылмады.",demoPins:"Демо ПИН",manager:"Менеджер",employees:"Қызметкерлер",employee:"Қызметкер",dashboard:"Тақта",documents:"Құжаттар",signOut:"Шығу",dashDesc:"Команда шолуы",avgPickRate:"Орт. жинау",avgDocCompliance:"Сәйкестік",fullyCompliant:"Толық сәйкес",needsAttention:"Назар",teamOverview:"Команда",role:"Рөлі",pickRate:"Жинау",trend:"Тенденция",docProgress:"Құжаттар",status:"Мәртебе",excellent:"Тамаша",attention:"Назар",inProgress:"Орындалуда",search:"Іздеу...",add:"+ Қосу",addEmployee:"Қызметкер қосу",fullName:"Толық аты",pinForSignIn:"ПИН",cancel:"Бас тарту",teamMembers:"мүшелер",docManageDesc:"Құжаттарды басқару",addDocument:"+ Қосу",docName:"Атауы",linkToDoc:"Сілтеме",linkHint:"Google Drive, SharePoint немесе Dropbox",type:"Түрі",sop:"СОП",contract:"Келісімшарт",sops:"Стандартты процедуралар",contracts:"Келісімшарттар",remove:"Жою",removeEmployee:"Жою",signed:"қол қойылды",backToEmployees:"← Артқа",pickRateHistory:"Тарих",weeklyTracking:"Апталық бақылау",addWeek:"+ Апта",week:"Апта",rate:"Көрсеткіш",target:"Мақсат",addPickRate:"Қосу",weekEnding:"Апта соңы",weekNumber:"Нөмір (1–26+)",pickRate0100:"Жинау (кг/с)",sopsDocs:"СОП",contractsDocs:"Келісімшарттар",managerNotes:"Ортақ жазбалар",privateNotes:"Жеке жазбалар",notesPlaceholder:"Қызметкерге...",privateNotesPlaceholder:"Тек сіз...",welcome:"Қош келдіңіз",latestPickRate:"Соңғы жинау",pickRateTrend:"Тенденция",yourDocStatus:"Құжат мәртебесі",reviewSign:"Қол қою",viewDoc:"Көру",viewSig:"Қолтаңба",signBelow:"Қол қойыңыз",clear:"Тазалау",confirmSign:"Растау",signHere:"Мұнда",signature:"Қолтаңба",close:"Жабу",needData:"2 апта қажет.",language:"Тіл",reviewed:"Қаралды",startDate:"Бастау",aboveTarget:"Жоғары",belowTarget:"Төмен",targetLine:"Мақсат",wk:"Ап",assignDocs:"Тағайындау",assignedDocs:"Тағайындалған",allEmployees:"Барлығы",noDocsAssigned:"Құжат жоқ",notesFromManager:"Менеджер жазбалары",exportExcel:"Экспорт",confirmReview:"Мен оқып түсіндім",markReviewed:"Белгілеу",reviewedAt:"Қаралды",typeName:"Атыңызды жазыңыз",downloadCert:"Сертификат жүктеу",contractText:"Келісімшарт мәтіні",contractTextHint:"Соңына дейін оқуы керек",scrollToBottom:"Жалғастыру үшін соңына дейін жылжытыңыз",readConfirm:"Мен оқып, түсініп, шарттарына келісемін",declaration:"Мен осы құжатты оқып, түсініп, шарттарына келісемін.",translationDisclaimer:"Бұл аударма. Ағылшын нұсқасы ресми құжат.",translating:"Аударылуда...",scrollReminder:"↓ Төмен жылжытыңыз",loading:"Жүктелуде..."},
  ky:{appName:"PeopleTrack",managerView:"Менеджер",signIn:"Кирүү",pinPlaceholder:"ПИН",pinPrompt:"ПИН киргизиңиз",pinError:"ПИН таанылган жок.",demoPins:"Демо ПИН",manager:"Менеджер",employees:"Кызматкерлер",employee:"Кызматкер",dashboard:"Панель",documents:"Документтер",signOut:"Чыгуу",dashDesc:"Команда сереби",avgPickRate:"Орт. чогултуу",avgDocCompliance:"Шайкештик",fullyCompliant:"Толук шайкеш",needsAttention:"Көңүл",teamOverview:"Команда",role:"Ролу",pickRate:"Чогултуу",trend:"Тенденция",docProgress:"Документтер",status:"Статус",excellent:"Мыкты",attention:"Көңүл",inProgress:"Жүрүүдө",search:"Издөө...",add:"+ Кошуу",addEmployee:"Кызматкер кошуу",fullName:"Толук аты",pinForSignIn:"ПИН",cancel:"Жокко чыгаруу",teamMembers:"мүчөлөр",docManageDesc:"Документтерди башкаруу",addDocument:"+ Кошуу",docName:"Аталышы",linkToDoc:"Шилтеме",linkHint:"Google Drive, SharePoint же Dropbox",type:"Түрү",sop:"СОП",contract:"Контракт",sops:"Стандарттуу процедуралар",contracts:"Контракттар",remove:"Жок кылуу",removeEmployee:"Жок кылуу",signed:"кол коюлду",backToEmployees:"← Артка",pickRateHistory:"Тарых",weeklyTracking:"Жумалык максаттар",addWeek:"+ Жума",week:"Жума",rate:"Көрсөткүч",target:"Максат",addPickRate:"Кошуу",weekEnding:"Жума аягы",weekNumber:"Номер (1–26+)",pickRate0100:"Чогултуу (кг/с)",sopsDocs:"СОП",contractsDocs:"Контракттар",managerNotes:"Бөлүшүлгөн жазуулар",privateNotes:"Жеке жазуулар",notesPlaceholder:"Кызматкерге...",privateNotesPlaceholder:"Сиз гана...",welcome:"Кош келиңиз",latestPickRate:"Акыркы чогултуу",pickRateTrend:"Тенденция",yourDocStatus:"Документ статусу",reviewSign:"Кол коюу",viewDoc:"Көрүү",viewSig:"Кол тамга",signBelow:"Кол коюңуз",clear:"Тазалоо",confirmSign:"Ырастоо",signHere:"Кол коюңуз",signature:"Кол тамга",close:"Жабуу",needData:"2 жума керек.",language:"Тил",reviewed:"Каралды",startDate:"Башталган күн",aboveTarget:"Жогору",belowTarget:"Төмөн",targetLine:"Максат",wk:"Жм",assignDocs:"Дайындоо",assignedDocs:"Дайындалган",allEmployees:"Баары",noDocsAssigned:"Документ жок",notesFromManager:"Менеджер жазуулары",exportExcel:"Экспорт",confirmReview:"Мен окуп түшүндүм",markReviewed:"Белгилөө",reviewedAt:"Каралды",typeName:"Атыңызды жазыңыз",downloadCert:"Сертификат жүктөө",contractText:"Контракт тексти",contractTextHint:"Аягына чейин окушу керек",scrollToBottom:"Улантуу үчүн аягына чейин жылдырыңыз",readConfirm:"Мен окуп, түшүнүп, шарттарына макулмун",declaration:"Мен бул документти окуп, түшүнүп, шарттарына макулмун.",translationDisclaimer:"Бул котормо. Англис версиясы расмий документ.",translating:"Которулууда...",scrollReminder:"↓ Төмөн жылдырыңыз",loading:"Жүктөлүүдө..."},
  mk:{appName:"PeopleTrack",managerView:"Менаџер",signIn:"Најава",pinPlaceholder:"ПИН",pinPrompt:"Внесете ПИН",pinError:"ПИН не е препознаен.",demoPins:"Демо ПИН",manager:"Менаџер",employees:"Вработени",employee:"Вработен",dashboard:"Табла",documents:"Документи",signOut:"Одјава",dashDesc:"Преглед на тим",avgPickRate:"Просек",avgDocCompliance:"Усогласеност",fullyCompliant:"Целосно",needsAttention:"Внимание",teamOverview:"Тим",role:"Улога",pickRate:"Норма",trend:"Тренд",docProgress:"Документи",status:"Статус",excellent:"Одличен",attention:"Внимание",inProgress:"Во тек",search:"Барај...",add:"+ Додади",addEmployee:"Додади вработен",fullName:"Целосно име",pinForSignIn:"ПИН",cancel:"Откажи",teamMembers:"членови",docManageDesc:"Управување со документи",addDocument:"+ Додади",docName:"Име",linkToDoc:"Линк",linkHint:"Google Drive, SharePoint или Dropbox",type:"Тип",sop:"СОП",contract:"Договор",sops:"Стандардни процедури",contracts:"Договори",remove:"Отстрани",removeEmployee:"Отстрани",signed:"потпишани",backToEmployees:"← Назад",pickRateHistory:"Историја",weeklyTracking:"Неделно следење",addWeek:"+ Недела",week:"Недела",rate:"Норма",target:"Цел",addPickRate:"Додади",weekEnding:"Крај на неделата",weekNumber:"Број (1–26+)",pickRate0100:"Норма (кг/ч)",sopsDocs:"СОП",contractsDocs:"Договори",managerNotes:"Споделени белешки",privateNotes:"Приватни белешки",notesPlaceholder:"За вработениот...",privateNotesPlaceholder:"Само вие...",welcome:"Добредојдовте",latestPickRate:"Последна норма",pickRateTrend:"Тренд",yourDocStatus:"Статус на документи",reviewSign:"Потпиши",viewDoc:"Погледни",viewSig:"Потпис",signBelow:"Потпишете се",clear:"Исчисти",confirmSign:"Потврди",signHere:"Потпис тука",signature:"Потпис",close:"Затвори",needData:"2 недели.",language:"Јазик",reviewed:"Прегледан",startDate:"Датум",aboveTarget:"Над целта",belowTarget:"Под целта",targetLine:"Цел",wk:"Нд",assignDocs:"Додели",assignedDocs:"Доделени",allEmployees:"Сите",noDocsAssigned:"Нема",notesFromManager:"Белешки",exportExcel:"Извоз",confirmReview:"Го прочитав и разбрав",markReviewed:"Означи",reviewedAt:"Прегледан",typeName:"Внесете име",downloadCert:"Преземи сертификат",contractText:"Текст на договор",contractTextHint:"Мора да скролираат до крај",scrollToBottom:"Скролирајте до крај за да продолжите",readConfirm:"Потврдувам дека прочитав, разбрав и се согласувам",declaration:"Потврдувам дека прочитав, разбрав и се согласувам со условите.",translationDisclaimer:"Ова е превод. Англиската верзија е официјална.",translating:"Се преведува...",scrollReminder:"↓ Скролирајте надолу",loading:"Се вчитува..."},
  ru:{appName:"PeopleTrack",managerView:"Менеджер",signIn:"Войти",pinPlaceholder:"ПИН",pinPrompt:"Введите ПИН",pinError:"ПИН не распознан.",demoPins:"Демо ПИН",manager:"Менеджер",employees:"Сотрудники",employee:"Сотрудник",dashboard:"Панель",documents:"Документы",signOut:"Выход",dashDesc:"Обзор команды",avgPickRate:"Ср. норма",avgDocCompliance:"Соответствие",fullyCompliant:"Полное",needsAttention:"Внимание",teamOverview:"Команда",role:"Роль",pickRate:"Норма",trend:"Тенденция",docProgress:"Документы",status:"Статус",excellent:"Отлично",attention:"Внимание",inProgress:"В процессе",search:"Поиск...",add:"+ Добавить",addEmployee:"Добавить",fullName:"Полное имя",pinForSignIn:"ПИН",cancel:"Отмена",teamMembers:"членов",docManageDesc:"Управление документами",addDocument:"+ Добавить",docName:"Название",linkToDoc:"Ссылка",linkHint:"Google Drive, SharePoint или Dropbox",type:"Тип",sop:"СОП",contract:"Договор",sops:"Стандартные процедуры",contracts:"Договоры",remove:"Удалить",removeEmployee:"Удалить",signed:"подписано",backToEmployees:"← Назад",pickRateHistory:"История",weeklyTracking:"Еженедельный учёт",addWeek:"+ Неделю",week:"Неделя",rate:"Норма",target:"Цель",addPickRate:"Добавить",weekEnding:"Край на седмицата",weekNumber:"Номер (1–26+)",pickRate0100:"Норма (кг/ч)",sopsDocs:"СОП",contractsDocs:"Договоры",managerNotes:"Общие заметки",privateNotes:"Приватные",notesPlaceholder:"Для сотрудника...",privateNotesPlaceholder:"Только вы...",welcome:"Добро пожаловать",latestPickRate:"Последняя норма",pickRateTrend:"Тенденция",yourDocStatus:"Статус документов",reviewSign:"Подписать",viewDoc:"Открыть",viewSig:"Подпись",signBelow:"Распишитесь",clear:"Очистить",confirmSign:"Подтвердить",signHere:"Подпись",signature:"Подпись",close:"Закрыть",needData:"Минимум 2 недели.",language:"Язык",reviewed:"Просмотрен",startDate:"Дата начала",aboveTarget:"Выше цели",belowTarget:"Ниже цели",targetLine:"Цель",wk:"Нд",assignDocs:"Назначить",assignedDocs:"Назначенные",allEmployees:"Все",noDocsAssigned:"Нет",notesFromManager:"Заметки менеджера",exportExcel:"Экспорт",confirmReview:"Я прочитал и понял",markReviewed:"Отметить",reviewedAt:"Просмотрен",typeName:"Введите имя",downloadCert:"Скачать сертификат",contractText:"Текст договора",contractTextHint:"Должны прокрутить до конца",scrollToBottom:"Прокрутите до конца чтобы продолжить",readConfirm:"Я подтверждаю, что прочитал, понял и согласен",declaration:"Я подтверждаю, что прочитал, понял и согласен с условиями этого документа.",translationDisclaimer:"Это перевод. Английская версия является официальной.",translating:"Перевод...",scrollReminder:"↓ Прокрутите вниз",loading:"Загрузка..."},
  uk:{appName:"PeopleTrack",managerView:"Менеджер",signIn:"Увійти",pinPlaceholder:"ПІН",pinPrompt:"Введіть ПІН",pinError:"ПІН не розпізнано.",demoPins:"Демо ПІН",manager:"Менеджер",employees:"Співробітники",employee:"Співробітник",dashboard:"Панель",documents:"Документи",signOut:"Вихід",dashDesc:"Огляд команди",avgPickRate:"Сер. норма",avgDocCompliance:"Відповідність",fullyCompliant:"Повна",needsAttention:"Увага",teamOverview:"Команда",role:"Роль",pickRate:"Норма",trend:"Тенденція",docProgress:"Документи",status:"Статус",excellent:"Відмінно",attention:"Увага",inProgress:"В процесі",search:"Пошук...",add:"+ Додати",addEmployee:"Додати",fullName:"Повне ім'я",pinForSignIn:"ПІН",cancel:"Скасувати",teamMembers:"членів",docManageDesc:"Керування документами",addDocument:"+ Додати",docName:"Назва",linkToDoc:"Посилання",linkHint:"Google Drive, SharePoint або Dropbox",type:"Тип",sop:"СОП",contract:"Договір",sops:"Стандартні процедури",contracts:"Договори",remove:"Видалити",removeEmployee:"Видалити",signed:"підписано",backToEmployees:"← Назад",pickRateHistory:"Історія",weeklyTracking:"Щотижневий облік",addWeek:"+ Тиждень",week:"Тиждень",rate:"Норма",target:"Ціль",addPickRate:"Додати",weekEnding:"Кінець тижня",weekNumber:"Номер (1–26+)",pickRate0100:"Норма (кг/ч)",sopsDocs:"СОП",contractsDocs:"Договори",managerNotes:"Спільні нотатки",privateNotes:"Приватні",notesPlaceholder:"Для співробітника...",privateNotesPlaceholder:"Тільки ви...",welcome:"Ласкаво просимо",latestPickRate:"Остання норма",pickRateTrend:"Тенденція",yourDocStatus:"Статус документів",reviewSign:"Підписати",viewDoc:"Відкрити",viewSig:"Підпис",signBelow:"Підпишіться",clear:"Очистити",confirmSign:"Підтвердити",signHere:"Підпис",signature:"Підпис",close:"Закрити",needData:"2 тижні.",language:"Мова",reviewed:"Переглянуто",startDate:"Дата",aboveTarget:"Вище цілі",belowTarget:"Нижче цілі",targetLine:"Ціль",wk:"Тж",assignDocs:"Призначити",assignedDocs:"Призначені",allEmployees:"Всі",noDocsAssigned:"Немає",notesFromManager:"Нотатки менеджера",exportExcel:"Експорт",confirmReview:"Я прочитав і зрозумів",markReviewed:"Позначити",reviewedAt:"Переглянуто",typeName:"Введіть ім'я",downloadCert:"Завантажити сертифікат",contractText:"Текст договору",contractTextHint:"Повинні прокрутити до кінця",scrollToBottom:"Прокрутіть до кінця щоб продовжити",readConfirm:"Я підтверджую, що прочитав, зрозумів і погоджуюсь",declaration:"Я підтверджую, що прочитав, зрозумів і погоджуюсь з умовами цього документа.",translationDisclaimer:"Це переклад. Англійська версія є офіційною.",translating:"Перекладається...",scrollReminder:"↓ Прокрутіть вниз",loading:"Завантаження..."},
  lt:{appName:"PeopleTrack",managerView:"Vadovo rodinys",signIn:"Prisijungti",pinPlaceholder:"PIN",pinPrompt:"Įveskite PIN kodą, kad prisijungtumėte",pinError:"PIN kodas neatpažintas.",demoPins:"Demonstraciniai PIN",manager:"Vadovas",employees:"Darbuotojai",employee:"Darbuotojas",dashboard:"Suvestinė",documents:"Dokumentai",signOut:"Atsijungti",dashDesc:"Komandos rezultatų ir dokumentų atitikties apžvalga",avgPickRate:"Vid. skynimo greitis",avgDocCompliance:"Vid. dokumentų atitiktis",fullyCompliant:"Visiškai atitinka",needsAttention:"Reikia dėmesio",teamOverview:"Komandos apžvalga",role:"Pareigos",pickRate:"Skynimo greitis",trend:"Tendencija",docProgress:"Dokumentų pažanga",status:"Būsena",excellent:"Puikiai",attention:"Dėmesio",inProgress:"Vykdoma",search:"Ieškoti...",add:"+ Pridėti",addEmployee:"Pridėti darbuotoją",fullName:"Vardas ir pavardė",pinForSignIn:"PIN (prisijungimui)",cancel:"Atšaukti",teamMembers:"komandos nariai",docManageDesc:"Tvarkyti SOP ir sutartis",addDocument:"+ Pridėti dokumentą",docName:"Dokumento pavadinimas",linkToDoc:"Nuoroda į dokumentą (neprivaloma)",linkHint:"Google Drive, SharePoint arba Dropbox nuoroda",type:"Tipas",sop:"SOP",contract:"Sutartis",sops:"Standartinės veiklos procedūros",contracts:"Sutartys",remove:"Pašalinti",removeEmployee:"Pašalinti darbuotoją",signed:"pasirašyta",backToEmployees:"← Atgal",pickRateHistory:"Skynimo greičio istorija",weeklyTracking:"Savaitinis stebėjimas su tikslais",addWeek:"+ Pridėti savaitę",week:"Savaitė",rate:"Greitis",target:"Tikslas",addPickRate:"Pridėti skynimo greitį",weekEnding:"Savaitės pabaiga",weekNumber:"Savaitės numeris (1–26+)",pickRate0100:"Skynimo greitis (kg/val.)",sopsDocs:"SOP",contractsDocs:"Sutartys",managerNotes:"Bendros pastabos",privateNotes:"Privačios pastabos",notesPlaceholder:"Matoma darbuotojui...",privateNotesPlaceholder:"Matote tik jūs...",welcome:"Sveiki",latestPickRate:"Naujausias skynimo greitis",pickRateTrend:"Skynimo greičio tendencija",yourDocStatus:"Jūsų dokumentų peržiūros būsena",reviewSign:"Pasirašyti sutartį",viewDoc:"Peržiūrėti dok.",viewSig:"Peržiūrėti parašą",signBelow:"Nupieškite savo parašą žemiau",clear:"Išvalyti",confirmSign:"Patvirtinti ir pasirašyti",signHere:"Pasirašykite čia",signature:"Parašas",close:"Uždaryti",needData:"Reikia bent 2 savaičių duomenų.",language:"Kalba",reviewed:"Peržiūrėta",startDate:"Pradžios data",aboveTarget:"Virš tikslo",belowTarget:"Žemiau tikslo",targetLine:"Tikslas",wk:"Sav.",assignDocs:"Priskirti",assignedDocs:"Priskirti dokumentai",allEmployees:"Visi darbuotojai",noDocsAssigned:"Dokumentų nepriskirta",notesFromManager:"Jūsų vadovo pastabos",exportExcel:"Eksportuoti ataskaitą",confirmReview:"Peržiūrėjau ir supratau šį dokumentą",markReviewed:"Pažymėti kaip peržiūrėtą",reviewedAt:"Peržiūrėta",typeName:"Įrašykite savo vardą ir pavardę",downloadCert:"Atsisiųsti pažymėjimą",contractText:"Sutarties tekstas",contractTextHint:"Prieš pasirašydami darbuotojai turi perskaityti visą tekstą",scrollToBottom:"Slinkite į apačią, kad tęstumėte",readConfirm:"Patvirtinu, kad perskaičiau, supratau ir sutinku su sąlygomis",declaration:"Patvirtinu, kad perskaičiau, supratau ir sutinku su šio dokumento sąlygomis. Peržiūrėjau visą sutarties tekstą. Suprantu, kad įrašydamas (-a) savo vardą ir pasirašydamas (-a) patvirtinu savo sutikimą.",translationDisclaimer:"Tai vertimas, skirtas jūsų supratimui. Galioja dokumento versija anglų kalba.",translating:"Verčiama...",scrollReminder:"↓ Slinkite žemyn, kad perskaitytumėte visą dokumentą",loading:"Įkeliama..."},
};
const LL = { en:"English",bg:"Български",kk:"Қазақша",ky:"Кыргызча",mk:"Македонски",ru:"Русский",uk:"Українська",lt:"Lietuvių",sq:"Shqip",uz:"Oʻzbek" };

const C = { bg:"#0c0e14",surface:"#14171f",surfaceAlt:"#1a1e2a",border:"#252a38",text:"#e4e7f0",textMuted:"#7d829a",textDim:"#4a4f65",accent:"#3b82f6",accentSoft:"rgba(59,130,246,0.1)",green:"#22c55e",greenSoft:"rgba(34,197,94,0.1)",amber:"#eab308",amberSoft:"rgba(234,179,8,0.1)",red:"#ef4444",redSoft:"rgba(239,68,68,0.1)",purple:"#8b5cf6",targetYellow:"#fbbf24" };

// ── Stable components (outside App to prevent re-render issues) ──
function Modal({ children, onClose, wide }) {
  return (<div style={{ position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:999 }} onClick={onClose}><div style={{ background:C.surface,border:`1px solid ${C.border}`,borderRadius:14,padding:28,width:wide?560:420,maxHeight:"90vh",overflowY:"auto" }} onClick={e=>e.stopPropagation()}>{children}</div></div>);
}

function LangSel({ lang, setLang }) {
  return (<select value={lang} onChange={e=>setLang(e.target.value)} style={{ padding:"6px 10px",borderRadius:7,border:`1px solid ${C.border}`,background:C.surfaceAlt,color:C.text,fontSize:12,outline:"none",cursor:"pointer",fontFamily:"inherit" }}>{Object.entries(LL).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>);
}

function ContractSignFlow({ doc, emp, lang, t, onSign, onCancel, onCache }) {
  const scrollRef = useRef(null); const canvasRef = useRef(null); const drawing = useRef(false);
  const [scrolledOk, setScrolledOk] = useState(false);
  const [readOk, setReadOk] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [hasDrawn, setHasDrawn] = useState(false);
  const [translated, setTranslated] = useState("");
  const [translating, setTranslating] = useState(false);
  const fields = doc.fields || [];
  const [fieldVals, setFieldVals] = useState({});
  const [trLabels, setTrLabels] = useState({});
  const ct = doc.contractText || "";
  const needsTr = lang !== "en" && ct;
  const fieldsKey = fields.map(f => f.id + "|" + f.label).join("~");
  // Prefer a pre-translated (cached) version so the worker opens it instantly;
  // otherwise translate live and hand the result back to be cached for next time.
  useEffect(() => {
    if (lang === "en") { setTranslated(""); setTrLabels({}); setTranslating(false); return; }
    const cached = doc.translations && doc.translations[lang];
    if (cached && cached.text !== undefined) { setTranslated(cached.text || ""); setTrLabels(cached.labels || {}); setTranslating(false); return; }
    let cancelled = false;
    setTranslating(true);
    Promise.all([
      ct ? translateText(ct, lang) : Promise.resolve(""),
      Promise.all(fields.map(f => translateText(f.label, lang).then(tx => [f.id, tx]))),
    ]).then(([tText, labelPairs]) => {
      if (cancelled) return;
      const labels = Object.fromEntries(labelPairs);
      setTranslated(tText); setTrLabels(labels); setTranslating(false);
      if (onCache) onCache(lang, { text: tText, labels });
    });
    return () => { cancelled = true; };
  }, [lang, ct, fieldsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const labelFor = (f) => lang === "en" ? f.label : (trLabels[f.id] || f.label);
  const translatedText = needsTr ? (translated||ct) : ct;
  // Fill any {{fieldId}} placeholders in the contract text with the worker's answers
  const displayText = translatedText.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, id) => (fieldVals[id] || "______"));
  const fieldsOk = fields.every(f => !f.required || (fieldVals[f.id] || "").trim());
  const setField = (id, v) => setFieldVals(prev => ({ ...prev, [id]: v }));
  const handleScroll = () => { const el=scrollRef.current; if(!el)return; if(el.scrollHeight-el.scrollTop-el.clientHeight<20) setScrolledOk(true); };
  const gp=e=>{const r=canvasRef.current.getBoundingClientRect();const p=e.touches?e.touches[0]:e;return{x:p.clientX-r.left,y:p.clientY-r.top};};
  const sd=e=>{e.preventDefault();drawing.current=true;const ctx=canvasRef.current.getContext("2d");const p=gp(e);ctx.beginPath();ctx.moveTo(p.x,p.y);};
  const mv=e=>{if(!drawing.current)return;e.preventDefault();setHasDrawn(true);const ctx=canvasRef.current.getContext("2d");const p=gp(e);ctx.lineTo(p.x,p.y);ctx.strokeStyle=C.text;ctx.lineWidth=2.5;ctx.lineCap="round";ctx.lineJoin="round";ctx.stroke();};
  const ed=()=>{drawing.current=false;};
  const clearSig=()=>{canvasRef.current.getContext("2d").clearRect(0,0,canvasRef.current.width,canvasRef.current.height);setHasDrawn(false);};
  const canSign=scrolledOk&&readOk&&typedName.trim().length>1&&hasDrawn&&fieldsOk;
  const inp={width:"100%",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surfaceAlt,color:C.text,fontSize:14,outline:"none",boxSizing:"border-box",fontFamily:"inherit"};
  const lbl={display:"block",fontSize:11,color:C.textMuted,marginBottom:5,textTransform:"uppercase",letterSpacing:0.8,fontWeight:600};
  return (<div>
    {ct && <div style={{marginBottom:16}}>
      {needsTr&&!translating&&<div style={{padding:"8px 12px",borderRadius:8,background:"rgba(251,191,36,0.1)",border:"1px solid rgba(251,191,36,0.25)",color:C.targetYellow,fontSize:12,marginBottom:10}}>⚠️ {t.translationDisclaimer}</div>}
      {translating&&<div style={{padding:20,textAlign:"center",color:C.textMuted,fontSize:13}}>{t.translating}</div>}
      {!translating&&<><div style={{position:"relative"}}><div ref={scrollRef} onScroll={handleScroll} style={{maxHeight:280,overflowY:"auto",padding:"16px 18px",background:"#fff",color:"#222",borderRadius:10,border:`2px solid ${scrolledOk?C.green:C.border}`,fontSize:13,lineHeight:1.7,whiteSpace:"pre-wrap"}}>{displayText}</div>{!scrolledOk&&<div style={{position:"absolute",bottom:0,left:0,right:0,height:50,background:"linear-gradient(transparent, rgba(255,255,255,0.95))",borderRadius:"0 0 10px 10px",display:"flex",alignItems:"flex-end",justifyContent:"center",paddingBottom:8,pointerEvents:"none"}}><span style={{fontSize:12,color:C.accent,fontWeight:600}}>{t.scrollReminder}</span></div>}</div>{!scrolledOk&&<div style={{fontSize:12,color:C.red,marginTop:8,fontWeight:600}}>{t.scrollToBottom}</div>}</>}
    </div>}
    {scrolledOk&&<div style={{marginBottom:16}}><label onClick={()=>setReadOk(!readOk)} style={{display:"flex",alignItems:"flex-start",gap:10,cursor:"pointer",padding:"12px 14px",borderRadius:10,background:readOk?C.greenSoft:C.surfaceAlt,border:`1px solid ${readOk?"rgba(34,197,94,0.25)":C.border}`}}><div style={{width:22,height:22,borderRadius:6,border:`2px solid ${readOk?C.green:C.textDim}`,background:readOk?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,marginTop:1}}>{readOk&&<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 7L6 10L11 4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}</div><div style={{fontSize:13,color:readOk?C.green:C.text,fontWeight:500,lineHeight:1.5}}>{t.readConfirm}</div></label></div>}
    {readOk&&<div>
      {fields.length>0&&<div style={{marginBottom:16,padding:"12px 14px",borderRadius:10,background:C.surfaceAlt,border:`1px solid ${C.border}`}}>
        <div style={{...lbl,marginBottom:10}}>{t.yourDetails||"Your details"}</div>
        {fields.map(f=>(<div key={f.id} style={{marginBottom:12}}>
          <label style={lbl}>{labelFor(f)}{f.required?" *":""}</label>
          {f.type==="select"
            ? <select value={fieldVals[f.id]||""} onChange={e=>setField(f.id,e.target.value)} style={{...inp,cursor:"pointer"}}><option value="">{t.selectOption||"Select…"}</option>{(f.options||[]).map((o,i)=><option key={i} value={o}>{o}</option>)}</select>
            : f.type==="date"
            ? <input type="date" value={fieldVals[f.id]||""} onChange={e=>setField(f.id,e.target.value)} style={inp}/>
            : <input value={fieldVals[f.id]||""} onChange={e=>setField(f.id,e.target.value)} placeholder={f.placeholder||""} style={inp}/>}
        </div>))}
      </div>}
      <div style={{padding:"12px 14px",borderRadius:8,background:"rgba(251,191,36,0.08)",border:"1px solid rgba(251,191,36,0.15)",color:C.text,fontSize:12,lineHeight:1.6,marginBottom:16}}><strong style={{color:C.targetYellow}}>Declaration:</strong><br/>{t.declaration}</div>
      <div style={{marginBottom:14}}><div style={lbl}>{t.typeName}</div><input value={typedName} onChange={e=>setTypedName(e.target.value)} placeholder={t.fullName} style={inp}/></div>
      <div style={lbl}>{t.signBelow}</div>
      <div style={{border:`1px solid ${C.border}`,borderRadius:10,overflow:"hidden",background:C.surfaceAlt,marginBottom:12,position:"relative"}}><canvas ref={canvasRef} width={320} height={120} style={{display:"block",width:"100%",height:120,cursor:"crosshair",touchAction:"none"}} onMouseDown={sd} onMouseMove={mv} onMouseUp={ed} onMouseLeave={ed} onTouchStart={sd} onTouchMove={mv} onTouchEnd={ed}/>{!hasDrawn&&<div style={{position:"absolute",top:"50%",left:"50%",transform:"translate(-50%,-50%)",color:C.textDim,fontSize:13,pointerEvents:"none"}}>{t.signHere}</div>}</div>
      <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}><button onClick={clearSig} style={{padding:"7px 14px",borderRadius:7,border:`1px solid ${C.border}`,background:"transparent",color:C.textMuted,fontWeight:600,fontSize:12,cursor:"pointer"}}>{t.clear}</button><button onClick={onCancel} style={{padding:"7px 14px",borderRadius:7,border:`1px solid ${C.border}`,background:"transparent",color:C.textMuted,fontWeight:600,fontSize:12,cursor:"pointer"}}>{t.cancel}</button><button onClick={()=>canSign&&onSign(canvasRef.current.toDataURL("image/png"),typedName.trim(),fieldVals)} style={{padding:"7px 18px",borderRadius:7,border:"none",background:C.green,color:"#fff",fontWeight:600,fontSize:12,cursor:"pointer",opacity:canSign?1:0.4}}>{t.confirmSign}</button></div>
    </div>}
  </div>);
}

function PickChart({ history, width=340, height=160, t }) {
  if(!history||history.length<2)return<div style={{color:C.textDim,fontSize:12,padding:20}}>{t.needData}</div>;
  const MIN_SCALE = 10; const MAX_SCALE = 35; const RANGE = MAX_SCALE - MIN_SCALE;
  const pad={t:18,r:14,b:30,l:38};const w=width-pad.l-pad.r,h=height-pad.t-pad.b;
  const pts=history.map((p,i)=>({x:pad.l+(i/(history.length-1))*w,y:pad.t+h-((p.rate-MIN_SCALE)/RANGE)*h,...p}));
  const tPts=history.map((p,i)=>({x:pad.l+(i/(history.length-1))*w,y:pad.t+h-((getTarget(p.wk||27)-MIN_SCALE)/RANGE)*h}));
  const lp=pts.map((p,i)=>`${i===0?"M":"L"}${p.x},${p.y}`).join(" ");
  const ap=`${lp} L${pts[pts.length-1].x},${pad.t+h} L${pts[0].x},${pad.t+h} Z`;
  const tLine=tPts.map((p,i)=>`${i===0?"M":"L"}${p.x},${p.y}`).join(" ");
  return(<svg width={width} height={height} style={{display:"block",overflow:"visible"}}>{[10,15,20,25,30,35].map(v=>{const y=pad.t+h-((v-MIN_SCALE)/RANGE)*h;return(<g key={v}><line x1={pad.l} y1={y} x2={pad.l+w} y2={y} stroke={C.border} strokeWidth={1}/><text x={pad.l-8} y={y+4} fill={C.textDim} fontSize={9} textAnchor="end" fontFamily="'JetBrains Mono',monospace">{v}</text></g>);})}<defs><linearGradient id="aGS" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.accent} stopOpacity="0.2"/><stop offset="100%" stopColor={C.accent} stopOpacity="0"/></linearGradient></defs><path d={ap} fill="url(#aGS)"/><path d={tLine} fill="none" stroke={C.targetYellow} strokeWidth={2} strokeDasharray="6,4" opacity={0.7}/><path d={lp} fill="none" stroke={C.accent} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"/>{pts.map((p,i)=>{const tgt=getTarget(p.wk||27);const col=p.rate>=tgt?C.green:C.red;return(<g key={i}><circle cx={p.x} cy={p.y} r={5} fill={C.surface} stroke={col} strokeWidth={2.5}/><text x={p.x} y={pad.t+h+14} fill={C.textMuted} fontSize={8} textAnchor="middle" fontFamily="'JetBrains Mono',monospace">{t.wk}{p.wk||"?"}</text><text x={p.x} y={p.y-10} fill={col} fontSize={10} fontWeight={700} textAnchor="middle" fontFamily="'JetBrains Mono',monospace">{p.rate}</text></g>);})}<text x={pad.l+w+4} y={tPts[tPts.length-1].y+4} fill={C.targetYellow} fontSize={9} fontWeight={600} fontFamily="'JetBrains Mono',monospace" opacity={0.8}>{t.targetLine}</text></svg>);
}

function Badge({children,color,bg}){return<span style={{display:"inline-block",padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:600,color,background:bg}}>{children}</span>;}
function Ring({percent,size=48,stroke=4,color}){const r=(size-stroke)/2,ci=2*Math.PI*r,off=ci-(percent/100)*ci;return(<svg width={size} height={size} style={{transform:"rotate(-90deg)"}}><circle cx={size/2} cy={size/2} r={r} fill="none" stroke={C.border} strokeWidth={stroke}/><circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeDasharray={ci} strokeDashoffset={off} strokeLinecap="round" style={{transition:"stroke-dashoffset 0.5s"}}/></svg>);}

// ── AI Assistant (manager only) ──
// Builds a plain-text snapshot of live app data for the assistant. PINs, usernames
// and private notes are deliberately excluded.
function buildAssistantContext(emps, docs, obDocs, obSubs) {
  const active = emps.filter(e => !e.archived);
  const lines = [`Date: ${todayDate()}`, `Team: ${active.length} active employees (${emps.length - active.length} archived)`, "", "EMPLOYEES:"];
  active.forEach(emp => {
    const ad = getAssignedDocs(docs, emp.id);
    const dp = docPct(emp.docChecks, ad);
    const last = emp.pickHistory[emp.pickHistory.length - 1];
    const pick = emp.trackPickRate === false ? "pick rate not tracked" : last ? `pick rate ${last.rate}/${getTarget(last.wk)} kg/hr target (week ${last.wk})` : "no pick rate data yet";
    const issues = [];
    ad.forEach(d => {
      const chk = emp.docChecks[d.id];
      if (!chk) issues.push(`"${d.name}" not completed`);
      else if (d.type === "contract" && chk.status && chk.status !== "signed") issues.push(`"${d.name}" opened but not signed`);
      else if (d.type === "sop") {
        const rs = getReviewStatus(chk, d.reviewMonths || 12);
        if (rs === "overdue") issues.push(`"${d.name}" review overdue`);
        else if (rs === "due_soon") issues.push(`"${d.name}" review due within 30 days`);
      }
    });
    lines.push(`- ${emp.name} (${emp.role}, started ${emp.startDate || "unknown"}): ${pick}; documents ${dp}% complete${issues.length ? "; outstanding: " + issues.join(", ") : ""}`);
  });
  lines.push("", "DOCUMENTS:");
  docs.forEach(d => {
    const aEmps = emps.filter(e => !e.archived && (d.assignedTo?.includes("all") || d.assignedTo?.includes(e.id)));
    const done = aEmps.filter(e => e.docChecks[d.id]).length;
    lines.push(`- ${d.name} (${d.type.toUpperCase()}): ${done}/${aEmps.length} ${d.type === "contract" ? "signed" : "reviewed"}`);
  });
  const pending = obSubs.filter(s => !s.status || s.status === "pending").length;
  const flagged = obSubs.filter(s => (s.flag_reasons || []).length > 0).length;
  lines.push("", `ONBOARDING: ${obDocs.length} active documents; ${obSubs.length} submissions, ${pending} awaiting review, ${flagged} with flagged health/safety answers`);
  return lines.join("\n");
}

function AssistantView({ emps, docs, obDocs, obSubs }) {
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, busy]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const next = [...msgs, { role: "user", content: text }];
    setMsgs(next); setInput(""); setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next, context: buildAssistantContext(emps, docs, obDocs, obSubs) })
      });
      const data = await res.json();
      setMsgs(m => [...m, { role: "assistant", content: data.reply || `Error: ${data.error || "no reply"}${data.details ? ` — ${data.details}` : ""}` }]);
    } catch (e) {
      setMsgs(m => [...m, { role: "assistant", content: "Error: couldn't reach the assistant. " + e.message }]);
    }
    setBusy(false);
  };

  const suggestions = ["Who needs attention this week?", "What's outstanding before our next audit?", "Summarise team compliance", "Help me plan onboarding for new pickers"];
  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>Assistant</h2>
      <p style={{ color: C.textMuted, marginBottom: 20, fontSize: 13 }}>AI assistant with live access to your team, document and onboarding data</p>
      <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, display: "flex", flexDirection: "column", height: "62vh", minHeight: 380 }}>
        <div style={{ flex: 1, overflowY: "auto", padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
          {msgs.length === 0 && (
            <div style={{ margin: "auto", textAlign: "center", maxWidth: 420 }}>
              <div style={{ fontSize: 30, marginBottom: 10 }}>✨</div>
              <div style={{ color: C.textMuted, fontSize: 13, marginBottom: 16 }}>Ask about team performance, compliance gaps, audit prep or planning. Try:</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {suggestions.map(s => <button key={s} onClick={() => setInput(s)} style={{ padding: "9px 14px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%", padding: "10px 14px", borderRadius: 12, fontSize: 13.5, lineHeight: 1.6, whiteSpace: "pre-wrap", background: m.role === "user" ? C.accent : C.surfaceAlt, color: m.role === "user" ? "#fff" : C.text, border: m.role === "user" ? "none" : `1px solid ${C.border}` }}>{m.content}</div>
          ))}
          {busy && <div style={{ alignSelf: "flex-start", padding: "10px 14px", borderRadius: 12, background: C.surfaceAlt, border: `1px solid ${C.border}`, color: C.textMuted, fontSize: 13 }}>Thinking…</div>}
          <div ref={endRef} />
        </div>
        <div style={{ borderTop: `1px solid ${C.border}`, padding: 12, display: "flex", gap: 8 }}>
          <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} placeholder="Ask your assistant… (Enter to send)" rows={1} style={{ flex: 1, padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13.5, outline: "none", resize: "none", fontFamily: "inherit", lineHeight: 1.5 }} />
          <button onClick={send} disabled={busy || !input.trim()} style={{ padding: "0 20px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: busy || !input.trim() ? 0.4 : 1 }}>Send</button>
        </div>
      </div>
    </div>
  );
}

// ── Onboarding: Employee Document View ──
function OnboardingDocView({ doc, existing, empName, onSubmit, onCancel, t, defaultLang }) {
  const body = doc.body;
  const [answers, setAnswers] = useState(existing?.answers || {});
  const [sigPng, setSigPng] = useState(null);
  const [hasDrawn, setHasDrawn] = useState(false);
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const [docLang, setDocLang] = useState(defaultLang || "en");
  const [translatedBody, setTranslatedBody] = useState(null);
  const [translating, setTranslating] = useState(false);
  const [transError, setTransError] = useState(null);

  // Translate document content when language changes
  useEffect(() => {
    if (docLang === "en") { setTranslatedBody(null); setTransError(null); return; }
    setTranslating(true);
    setTransError(null);
    // Extract all translatable strings and send as numbered lines
    const strings = [];
    if (body.intro) strings.push(body.intro);
    if (body.sections) body.sections.forEach(s => { strings.push(s.title); strings.push(s.content); });
    if (body.items) body.items.forEach(it => strings.push(it.text));
    if (body.questions) body.questions.forEach(q => strings.push(q.text));
    const numbered = strings.map((s, i) => `[${i}] ${s}`).join("\n\n");
    translateText(numbered, docLang).then(result => {
      try {
        if (result.includes("[TRANSLATION ERROR") || result.includes("[FETCH ERROR")) {
          setTransError(result.substring(0, 200));
          setTranslatedBody(null);
          setTranslating(false);
          return;
        }
        // Parse numbered lines back
        const translated = {};
        const lines = result.split(/\[(\d+)\]\s*/);
        for (let i = 1; i < lines.length; i += 2) {
          translated[parseInt(lines[i])] = lines[i + 1]?.trim() || strings[parseInt(lines[i])];
        }
        // Reconstruct body with translations
        let idx = 0;
        const newBody = { ...body };
        if (body.intro) { newBody.intro = translated[idx] || body.intro; idx++; }
        if (body.sections) { newBody.sections = body.sections.map(s => { const t2 = translated[idx] || s.title; idx++; const c2 = translated[idx] || s.content; idx++; return { ...s, title: t2, content: c2 }; }); }
        if (body.items) { newBody.items = body.items.map(it => { const t2 = translated[idx] || it.text; idx++; return { ...it, text: t2 }; }); }
        if (body.questions) { newBody.questions = body.questions.map(q => { const t2 = translated[idx] || q.text; idx++; return { ...q, text: t2 }; }); }
        setTranslatedBody(newBody);
        setTransError(null);
      } catch (e) { setTransError("Parse error: " + e.message); setTranslatedBody(null); }
      setTranslating(false);
    }).catch(e => { setTransError("Fetch error: " + e.message); setTranslating(false); });
  }, [docLang, body]);

  const displayBody = (docLang !== "en" && translatedBody) ? translatedBody : body;
  const gp = e => { const r = canvasRef.current.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x: p.clientX - r.left, y: p.clientY - r.top }; };
  const sd = e => { e.preventDefault(); drawing.current = true; const ctx = canvasRef.current.getContext("2d"); const p = gp(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
  const mv = e => { if (!drawing.current) return; e.preventDefault(); setHasDrawn(true); const ctx = canvasRef.current.getContext("2d"); const p = gp(e); ctx.lineTo(p.x, p.y); ctx.strokeStyle = C.text; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke(); };
  const ed = () => { drawing.current = false; };
  const clearSig = () => { canvasRef.current.getContext("2d").clearRect(0, 0, canvasRef.current.width, canvasRef.current.height); setHasDrawn(false); };

  const isComplete = () => {
    if (doc.kind === "acknowledge") return !!answers.acknowledged;
    if (doc.kind === "checklist") return (displayBody.items || []).every(it => answers.items?.[it.id]);
    if (doc.kind === "questionnaire") return (displayBody.questions || []).every(q => answers[q.id]?.value === "yes" || answers[q.id]?.value === "no");
    return false;
  };
  const canSubmit = isComplete() && hasDrawn;

  const handleSubmit = () => {
    if (!canSubmit) return;
    const sig = canvasRef.current.toDataURL("image/png");
    onSubmit(answers, sig);
  };

  const lbl = { display: "block", fontSize: 11, color: C.textMuted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600 };

  return (
    <div>
      <button onClick={onCancel} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 14, padding: 0 }}>← Back</button>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700 }}>{doc.title}</h2>
        <select value={docLang} onChange={e => setDocLang(e.target.value)} style={{ padding: "6px 10px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 12, outline: "none", cursor: "pointer", fontFamily: "inherit" }}>
          {Object.entries(LL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {docLang !== "en" && !translating && !transError && <div style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.25)", color: C.targetYellow, fontSize: 12, marginBottom: 10 }}>⚠️ Translation provided for understanding. The English version is the authoritative document.</div>}
      {transError && <div style={{ padding: "8px 12px", borderRadius: 8, background: C.redSoft, border: "1px solid rgba(239,68,68,0.3)", color: C.red, fontSize: 12, marginBottom: 10 }}>❌ Translation failed: {transError}</div>}
      {translating && <div style={{ padding: 20, textAlign: "center", color: C.textMuted, fontSize: 13 }}>{t.translating}</div>}
      {!translating && <>
      {displayBody.intro && <p style={{ color: C.textMuted, fontSize: 13, lineHeight: 1.6, marginBottom: 20, whiteSpace: "pre-line" }}>{displayBody.intro}</p>}

      {doc.kind === "acknowledge" && (
        <div>
          {(displayBody.sections || []).map((sec, i) => (
            <div key={i} style={{ marginBottom: 16, padding: "14px 16px", background: C.surfaceAlt, borderRadius: 10, border: `1px solid ${C.border}` }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6, color: C.text }}>{sec.title}</div>
              <div style={{ fontSize: 13, color: C.textMuted, lineHeight: 1.6, whiteSpace: "pre-line" }}>{sec.content}</div>
            </div>
          ))}
          <label onClick={() => setAnswers({ ...answers, acknowledged: !answers.acknowledged })} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: "12px 14px", borderRadius: 10, background: answers.acknowledged ? C.greenSoft : C.surfaceAlt, border: `1px solid ${answers.acknowledged ? "rgba(34,197,94,0.25)" : C.border}`, marginTop: 12 }}>
            <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${answers.acknowledged ? C.green : C.textDim}`, background: answers.acknowledged ? C.green : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{answers.acknowledged && <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 7L6 10L11 4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div>
            <span style={{ fontSize: 13, fontWeight: 600, color: answers.acknowledged ? C.green : C.text }}>I have read and understood this document</span>
          </label>
        </div>
      )}

      {/* Checklist type */}
      {doc.kind === "checklist" && (
        <div>
          {(displayBody.items || []).map(item => {
            const ticked = !!answers.items?.[item.id];
            return (
              <label key={item.id} onClick={() => { const items = { ...(answers.items || {}), [item.id]: !ticked }; setAnswers({ ...answers, items }); }} style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer", padding: "10px 14px", borderRadius: 8, background: ticked ? C.greenSoft : C.surfaceAlt, border: `1px solid ${ticked ? "rgba(34,197,94,0.18)" : C.border}`, marginBottom: 6 }}>
                <div style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${ticked ? C.green : C.textDim}`, background: ticked ? C.green : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 2 }}>{ticked && <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6L5 8.5L9.5 3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div>
                <span style={{ fontSize: 13, color: ticked ? C.green : C.text, lineHeight: 1.5 }}>{item.text}</span>
              </label>
            );
          })}
          <div style={{ fontSize: 12, color: C.textMuted, marginTop: 8 }}>
            {Object.values(answers.items || {}).filter(Boolean).length} / {(displayBody.items || []).length} completed
          </div>
        </div>
      )}

      {/* Questionnaire type */}
      {doc.kind === "questionnaire" && (
        <div>
          {(displayBody.questions || []).map(q => {
            const val = answers[q.id]?.value;
            const flagged = q.flag_on && val === q.flag_on;
            return (
              <div key={q.id} style={{ padding: "12px 14px", borderRadius: 10, background: flagged ? C.redSoft : C.surfaceAlt, border: `1px solid ${flagged ? "rgba(239,68,68,0.2)" : C.border}`, marginBottom: 8 }}>
                <div style={{ fontSize: 13, color: C.text, lineHeight: 1.5, marginBottom: 10 }}>{q.text}</div>
                <div style={{ display: "flex", gap: 8 }}>
                  {["yes", "no"].map(opt => (
                    <button key={opt} onClick={() => setAnswers({ ...answers, [q.id]: { value: opt } })} style={{ padding: "6px 20px", borderRadius: 7, border: `1px solid ${val === opt ? (opt === "yes" && q.flag_on === "yes" ? C.red : C.green) : C.border}`, background: val === opt ? (opt === "yes" && q.flag_on === "yes" ? C.redSoft : C.greenSoft) : "transparent", color: val === opt ? (opt === "yes" && q.flag_on === "yes" ? C.red : C.green) : C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer", textTransform: "capitalize" }}>{opt === "yes" ? "Yes" : "No"}</button>
                  ))}
                </div>
                {flagged && <div style={{ fontSize: 11, color: C.red, marginTop: 6, fontWeight: 600 }}>⚠ This answer will be flagged for manager review</div>}
              </div>
            );
          })}
        </div>
      )}

      {/* Signature */}
      {isComplete() && (
        <div style={{ marginTop: 20 }}>
          <div style={{ padding: "12px 14px", borderRadius: 8, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.15)", color: C.text, fontSize: 12, lineHeight: 1.6, marginBottom: 14 }}>
            <strong style={{ color: C.targetYellow }}>Declaration:</strong> I, {empName}, confirm that I have read, understood, and completed this document truthfully.
          </div>
          <div style={lbl}>Sign below</div>
          <div style={{ border: `1px solid ${C.border}`, borderRadius: 10, overflow: "hidden", background: C.surfaceAlt, marginBottom: 12, position: "relative" }}>
            <canvas ref={canvasRef} width={320} height={120} style={{ display: "block", width: "100%", height: 120, cursor: "crosshair", touchAction: "none" }} onMouseDown={sd} onMouseMove={mv} onMouseUp={ed} onMouseLeave={ed} onTouchStart={sd} onTouchMove={mv} onTouchEnd={ed} />
            {!hasDrawn && <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", color: C.textDim, fontSize: 13, pointerEvents: "none" }}>Sign here</div>}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={clearSig} style={{ padding: "7px 14px", borderRadius: 7, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer" }}>{t.clear}</button>
            <button onClick={handleSubmit} style={{ padding: "7px 18px", borderRadius: 7, border: "none", background: C.green, color: "#fff", fontWeight: 600, fontSize: 12, cursor: "pointer", opacity: canSubmit ? 1 : 0.4 }}>Submit & Sign</button>
          </div>
        </div>
      )}
      </>}
    </div>
  );
}

// ── Onboarding: Manager Review Detail ──
function ManagerReviewDetail({ sub, doc, empName, onApprove, onReject, onBack, t, selfReview }) {
  const [notes, setNotes] = useState(sub.manager_notes || "");
  const [sigPng, setSigPng] = useState(null);
  const [empSig, setEmpSig] = useState(sub.signature_png || null);
  useEffect(() => {
    let live = true;
    if (!sub.signature_png) fetchSubSignatures(sub.id).then(s => { if (live) setEmpSig(s.signature_png || null); });
    return () => { live = false; };
  }, [sub.id, sub.signature_png]);
  const [hasDrawn, setHasDrawn] = useState(false);
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const gp = e => { const r = canvasRef.current.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x: p.clientX - r.left, y: p.clientY - r.top }; };
  const sd = e => { e.preventDefault(); drawing.current = true; const ctx = canvasRef.current.getContext("2d"); const p = gp(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
  const mv = e => { if (!drawing.current) return; e.preventDefault(); setHasDrawn(true); const ctx = canvasRef.current.getContext("2d"); const p = gp(e); ctx.lineTo(p.x, p.y); ctx.strokeStyle = C.text; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke(); };
  const ed = () => { drawing.current = false; };
  const body = doc.body;

  return (
    <div>
      <button onClick={onBack} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 14, padding: 0 }}>← Back</button>
      <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{doc.title}</h2>
      <div style={{ color: C.textMuted, fontSize: 13, marginBottom: 16 }}>Submitted by {empName} · {sub.submitted_at ? new Date(sub.submitted_at).toLocaleString() : ""}</div>

      {sub.flag_reasons?.length > 0 && (
        <div style={{ padding: "12px 14px", borderRadius: 10, background: C.redSoft, border: "1px solid rgba(239,68,68,0.2)", marginBottom: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: C.red, marginBottom: 8 }}>⚠ Flagged Answers ({sub.flag_reasons.length})</div>
          {sub.flag_reasons.map((f, i) => (
            <div key={i} style={{ fontSize: 12, color: C.text, marginBottom: 4 }}>• {f.question} — answered <strong style={{ color: C.red }}>{f.answer}</strong></div>
          ))}
        </div>
      )}

      {/* Show answers */}
      {doc.kind === "acknowledge" && <div style={{ padding: "10px 14px", borderRadius: 8, background: C.greenSoft, fontSize: 13, color: C.green, marginBottom: 12 }}>✅ Employee acknowledged all sections</div>}
      {doc.kind === "checklist" && (
        <div style={{ marginBottom: 12 }}>{(body.items || []).map(item => {
          const ticked = !!sub.answers?.items?.[item.id];
          return <div key={item.id} style={{ padding: "6px 10px", fontSize: 12, color: ticked ? C.green : C.red, display: "flex", gap: 6, alignItems: "center" }}>{ticked ? "✅" : "❌"} {item.text}</div>;
        })}</div>
      )}
      {doc.kind === "questionnaire" && (
        <div style={{ marginBottom: 12 }}>{(body.questions || []).map(q => {
          const val = sub.answers?.[q.id]?.value;
          const flagged = q.flag_on && val === q.flag_on;
          return <div key={q.id} style={{ padding: "8px 10px", fontSize: 12, color: flagged ? C.red : C.text, background: flagged ? C.redSoft : "transparent", borderRadius: 6, marginBottom: 4 }}>{q.text}: <strong>{val || "—"}</strong></div>;
        })}</div>
      )}

      {empSig && <div style={{ marginBottom: 16 }}><div style={{ fontSize: 11, color: C.textMuted, fontWeight: 600, textTransform: "uppercase", marginBottom: 6 }}>Employee Signature</div><img src={empSig} alt="Sig" style={{ maxWidth: 300, borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt }} /></div>}

      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 11, color: C.textMuted, fontWeight: 600, textTransform: "uppercase", marginBottom: 5 }}>Manager Notes</div>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit", resize: "vertical" }} placeholder="Add notes if needed..." />
      </div>

      <div style={{ fontSize: 11, color: C.textMuted, fontWeight: 600, textTransform: "uppercase", marginBottom: 5 }}>Manager Countersignature</div>
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 10, overflow: "hidden", background: C.surfaceAlt, marginBottom: 12, position: "relative" }}>
        <canvas ref={canvasRef} width={320} height={100} style={{ display: "block", width: "100%", height: 100, cursor: "crosshair", touchAction: "none" }} onMouseDown={sd} onMouseMove={mv} onMouseUp={ed} onMouseLeave={ed} onTouchStart={sd} onTouchMove={mv} onTouchEnd={ed} />
        {!hasDrawn && <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", color: C.textDim, fontSize: 12, pointerEvents: "none" }}>Countersign here</div>}
      </div>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button onClick={() => onReject(notes)} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.redSoft, color: C.red, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Send Back for Redo</button>
        {selfReview ? <span style={{ alignSelf: "center", fontSize: 12, color: C.textMuted }}>This is your own form — another manager needs to approve it.</span> : <button onClick={() => { if (!hasDrawn) return; onApprove(notes, canvasRef.current.toDataURL("image/png")); }} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.green, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: hasDrawn ? 1 : 0.4 }}>Approve & Countersign</button>}
      </div>
    </div>
  );
}


// ── Staff "My hours & pay" (finalised/locked pay runs only; see pt_emp_pay / pt_my_pay) ──
// Card wording per language. Placeholders: {d} date, {n} minutes, {w}/{p} hours.
// Missing keys fall back to English.
const PAY_T = {
  en: { title: "My hours & pay", tab: "My pay", week: "Week ending {d}", fortnight: "Fortnight ending {d}", worked: "Hours worked", paid: "Hours paid", gross: "Gross pay", earlier: "Earlier weeks", showDaily: "Show daily breakdown ▾", hideDaily: "Hide daily breakdown ▴", showDays: "Show days ▾", hideDays: "Hide days ▴", brk: "break {n} min", drive: "+{n} min driving", total: "Total hours worked", h: "h", wp: "{w} h worked · {p} h paid", none: "No finalised weeks yet. Your hours and pay appear here once each week is finalised.", noClock: "No clock-in records for this period.", note: "Gross pay is before tax and other deductions. Your payslip shows your take-home pay.", months: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec", days: "Sun Mon Tue Wed Thu Fri Sat" },
  bg: { title: "Моите часове и заплащане", tab: "Моето заплащане", week: "Седмица, приключваща на {d}", fortnight: "Две седмици, приключващи на {d}", worked: "Отработени часове", paid: "Платени часове", gross: "Брутно заплащане", earlier: "Предишни седмици", showDaily: "Покажи по дни ▾", hideDaily: "Скрий по дни ▴", showDays: "Покажи дните ▾", hideDays: "Скрий дните ▴", brk: "почивка {n} мин", drive: "+{n} мин шофиране", total: "Общо отработени часове", h: "ч", wp: "{w} ч отработени · {p} ч платени", none: "Все още няма приключени седмици. Часовете и заплащането ви ще се появят тук, след като всяка седмица бъде приключена.", noClock: "Няма записи за идване и тръгване за този период.", note: "Брутното заплащане е преди данъци и други удръжки. Във фиша за заплата е сумата, която получавате на ръка.", months: "яну фев мар апр май юни юли авг сеп окт ное дек", days: "нд пн вт ср чт пт сб" },
  kk: { title: "Менің сағаттарым мен төлемім", tab: "Менің төлемім", week: "{d} аяқталатын апта", fortnight: "{d} аяқталатын екі апта", worked: "Жұмыс істеген сағат", paid: "Төленген сағат", gross: "Жалпы төлем (брутто)", earlier: "Алдыңғы апталар", showDaily: "Күндер бойынша көрсету ▾", hideDaily: "Күндер бойынша жасыру ▴", showDays: "Күндерді көрсету ▾", hideDays: "Күндерді жасыру ▴", brk: "үзіліс {n} мин", drive: "+{n} мин көлік жүргізу", total: "Барлығы жұмыс істеген сағат", h: "сағ", wp: "{w} сағ жұмыс · {p} сағ төленді", none: "Әзірге аяқталған апталар жоқ. Әр апта аяқталғаннан кейін сағаттарыңыз бен төлеміңіз осында көрсетіледі.", noClock: "Бұл кезеңде келу-кету белгілері жоқ.", note: "Жалпы төлем салықтар мен басқа ұстап қалулар шегерілгенге дейін көрсетілген. Қолға алатын соманы есеп парағынан қараңыз.", months: "қаң ақп нау сәу мам мау шіл там қыр қаз қар жел", days: "жс дс сс ср бс жм сб" },
  ky: { title: "Менин сааттарым жана төлөмүм", tab: "Менин төлөмүм", week: "{d} аяктаган жума", fortnight: "{d} аяктаган эки жума", worked: "Иштеген саат", paid: "Төлөнгөн саат", gross: "Жалпы төлөм (брутто)", earlier: "Мурунку жумалар", showDaily: "Күндөр боюнча көрсөтүү ▾", hideDaily: "Күндөр боюнча жашыруу ▴", showDays: "Күндөрдү көрсөтүү ▾", hideDays: "Күндөрдү жашыруу ▴", brk: "тыныгуу {n} мүн", drive: "+{n} мүн айдоо", total: "Бардыгы иштеген саат", h: "саат", wp: "{w} саат иштеди · {p} саат төлөндү", none: "Азырынча жабылган жумалар жок. Ар бир жума жабылгандан кийин сааттарыңыз жана төлөмүңүз ушул жерде көрүнөт.", noClock: "Бул мезгилде келүү-кетүү белгилери жок.", note: "Жалпы төлөм салыктар жана башка кармоолор алынганга чейинки сумма. Колго ала турган сумманы эсеп баракчаңыздан караңыз.", months: "янв фев мар апр май июн июл авг сен окт ноя дек", days: "жек дүй шей шар бей жума ишм" },
  mk: { title: "Мои часови и плата", tab: "Мојата плата", week: "Недела што завршува на {d}", fortnight: "Две недели што завршуваат на {d}", worked: "Одработени часови", paid: "Платени часови", gross: "Бруто плата", earlier: "Претходни недели", showDaily: "Прикажи по денови ▾", hideDaily: "Скриј по денови ▴", showDays: "Прикажи денови ▾", hideDays: "Скриј денови ▴", brk: "пауза {n} мин", drive: "+{n} мин возење", total: "Вкупно одработени часови", h: "ч", wp: "{w} ч одработени · {p} ч платени", none: "Сè уште нема завршени недели. Вашите часови и плата ќе се појават тука откако секоја недела ќе биде завршена.", noClock: "Нема евиденција на доаѓање и заминување за овој период.", note: "Бруто платата е пред данок и други одбивања. На платниот лист е сумата што ја добивате на рака.", months: "јан фев мар апр мај јун јул авг сеп окт ное дек", days: "нед пон вто сре чет пет саб" },
  ru: { title: "Мои часы и оплата", tab: "Моя оплата", week: "Неделя, заканчивающаяся {d}", fortnight: "Две недели, заканчивающиеся {d}", worked: "Отработано часов", paid: "Оплачено часов", gross: "Оплата брутто", earlier: "Предыдущие недели", showDaily: "Показать по дням ▾", hideDaily: "Скрыть по дням ▴", showDays: "Показать дни ▾", hideDays: "Скрыть дни ▴", brk: "перерыв {n} мин", drive: "+{n} мин вождения", total: "Всего отработано часов", h: "ч", wp: "{w} ч отработано · {p} ч оплачено", none: "Пока нет закрытых недель. Ваши часы и оплата появятся здесь после закрытия каждой недели.", noClock: "Нет отметок прихода и ухода за этот период.", note: "Оплата брутто указана до вычета налогов и других удержаний. Сумму на руки смотрите в расчётном листе.", months: "янв фев мар апр мая июн июл авг сен окт ноя дек", days: "вс пн вт ср чт пт сб" },
  uk: { title: "Мої години та оплата", tab: "Моя оплата", week: "Тиждень, що закінчується {d}", fortnight: "Два тижні, що закінчуються {d}", worked: "Відпрацьовано годин", paid: "Оплачено годин", gross: "Оплата брутто", earlier: "Попередні тижні", showDaily: "Показати по днях ▾", hideDaily: "Сховати по днях ▴", showDays: "Показати дні ▾", hideDays: "Сховати дні ▴", brk: "перерва {n} хв", drive: "+{n} хв водіння", total: "Усього відпрацьовано годин", h: "год", wp: "{w} год відпрацьовано · {p} год оплачено", none: "Закритих тижнів ще немає. Ваші години та оплата з’являться тут після закриття кожного тижня.", noClock: "Немає відміток приходу та виходу за цей період.", note: "Оплата брутто вказана до сплати податків та інших утримань. Суму до виплати дивіться у розрахунковому листі.", months: "січ лют бер кві тра чер лип сер вер жов лис гру", days: "нд пн вт ср чт пт сб" },
  lt: { title: "Mano valandos ir užmokestis", tab: "Mano užmokestis", week: "Savaitė, pasibaigusi {d}", fortnight: "Dvi savaitės, pasibaigusios {d}", worked: "Dirbta valandų", paid: "Apmokėta valandų", gross: "Bruto užmokestis", earlier: "Ankstesnės savaitės", showDaily: "Rodyti pagal dienas ▾", hideDaily: "Slėpti pagal dienas ▴", showDays: "Rodyti dienas ▾", hideDays: "Slėpti dienas ▴", brk: "pertrauka {n} min.", drive: "+{n} min. vairavimo", total: "Iš viso dirbta valandų", h: "val.", wp: "{w} val. dirbta · {p} val. apmokėta", none: "Užbaigtų savaičių dar nėra. Jūsų valandos ir užmokestis atsiras čia, kai kiekviena savaitė bus užbaigta.", noClock: "Šiam laikotarpiui nėra atvykimo ir išvykimo įrašų.", note: "Bruto užmokestis nurodytas prieš mokesčius ir kitus atskaitymus. Į rankas gaunamą sumą rasite algalapyje.", months: "saus vas kov bal geg birž liep rugp rugs spal lapkr gruod", days: "sk pr an tr kt pn št" },
  sq: { title: "Orët dhe pagesa ime", tab: "Pagesa ime", week: "Java që përfundon më {d}", fortnight: "Dy javët që përfundojnë më {d}", worked: "Orë të punuara", paid: "Orë të paguara", gross: "Paga bruto", earlier: "Javët e mëparshme", showDaily: "Shfaq sipas ditëve ▾", hideDaily: "Fshih sipas ditëve ▴", showDays: "Shfaq ditët ▾", hideDays: "Fshih ditët ▴", brk: "pushim {n} min", drive: "+{n} min drejtim mjeti", total: "Gjithsej orë të punuara", h: "orë", wp: "{w} orë të punuara · {p} orë të paguara", none: "Ende nuk ka javë të përfunduara. Orët dhe pagesa juaj do të shfaqen këtu pasi të përfundojë çdo javë.", noClock: "Nuk ka regjistrime hyrjeje dhe daljeje për këtë periudhë.", note: "Paga bruto është para taksave dhe zbritjeve të tjera. Fletëpagesa juaj tregon shumën që merrni në dorë.", months: "jan shk mar pri maj qer korr gush sht tet nën dhj", days: "Die Hën Mar Mër Enj Pre Sht" },
  uz: { title: "Mening soatlarim va ish haqim", tab: "Mening ish haqim", week: "{d} kuni tugagan hafta", fortnight: "{d} kuni tugagan ikki hafta", worked: "Ishlangan soatlar", paid: "To‘langan soatlar", gross: "Yalpi ish haqi", earlier: "Oldingi haftalar", showDaily: "Kunlar bo‘yicha ko‘rsatish ▾", hideDaily: "Kunlar bo‘yicha yashirish ▴", showDays: "Kunlarni ko‘rsatish ▾", hideDays: "Kunlarni yashirish ▴", brk: "tanaffus {n} daq", drive: "+{n} daq haydash", total: "Jami ishlangan soatlar", h: "soat", wp: "{w} soat ishlandi · {p} soat to‘landi", none: "Hozircha yakunlangan haftalar yo‘q. Har bir hafta yakunlangach, soatlaringiz va ish haqingiz shu yerda ko‘rinadi.", noClock: "Bu davr uchun kelish-ketish qaydlari yo‘q.", note: "Yalpi ish haqi soliqlar va boshqa ushlanmalardan oldingi summa. Qo‘lingizga tegadigan summa hisob-kitob varaqangizda ko‘rsatilgan.", months: "yan fev mar apr may iyn iyl avg sen okt noy dek", days: "Ya Du Se Ch Pa Ju Sh" },
};
function payT(lang) { const L = PAY_T[lang] || {}; return (k, vars) => { let s = L[k] != null ? L[k] : PAY_T.en[k]; if (vars) Object.keys(vars).forEach(v => { s = s.split("{" + v + "}").join(String(vars[v])); }); return s; }; }
// Dates are formatted from our own month/day names rather than the phone's locale
// data, which is incomplete for some of these languages on some devices.
function ymd(d) { const [y, m, dd] = String(d).split("-").map(Number); return { y, m, dd, wd: new Date(Date.UTC(y, m - 1, dd)).getUTCDay() }; }
function fmtPayDate(d, lang) { try { const tr = payT(lang); const p = ymd(d); return `${p.dd} ${tr("months").split(" ")[p.m - 1]} ${p.y}`; } catch { return d; } }
function fmtHours(h) { const n = Number(h); return isFinite(n) ? (Math.round(n * 100) / 100).toString() : "—"; }
function fmtGross(g) { const n = Number(g); return isFinite(n) ? "£" + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"; }
const LDN = "Europe/London";
function fmtClock(ts) { try { return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: LDN }); } catch { return "—"; } }
function fmtDay(d, lang) { try { const tr = payT(lang); const p = ymd(d); return `${tr("days").split(" ")[p.wd]} ${p.dd} ${tr("months").split(" ")[p.m - 1]}`; } catch { return d; } }
function shiftsFor(shifts, r) { return (shifts || []).filter(s => s.work_date >= r.week_start && s.work_date <= r.week_end).sort((a, b) => String(a.in_time).localeCompare(String(b.in_time))); }
// Day-by-day hours for one pay period. paid_hours per shift = clocked - break + driving,
// and sums exactly to the period's "hours worked" (same source the harvest app pays from).
function ShiftBreakdown({ shifts, total, lang }) {
  const tr = payT(lang);
  if (!shifts.length) return <div style={{ fontSize: 12, color: C.textMuted, padding: "8px 0" }}>{tr("noClock")}</div>;
  return (
    <div style={{ background: C.surfaceAlt, borderRadius: 10, padding: "4px 12px", marginTop: 8 }}>
      {shifts.map((s, i) => {
        const extras = [s.break_minutes > 0 ? tr("brk", { n: s.break_minutes }) : null, s.driving_minutes > 0 ? tr("drive", { n: s.driving_minutes }) : null].filter(Boolean).join(" · ");
        return (
          <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 0", borderTop: i ? `1px solid ${C.border}` : "none" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{fmtDay(s.work_date, lang)}</div>
              <div style={{ fontSize: 12, color: C.textMuted, marginTop: 2 }}>{fmtClock(s.in_time)} – {fmtClock(s.out_time)}{extras ? ` · ${extras}` : ""}</div>
            </div>
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, fontSize: 14, whiteSpace: "nowrap" }}>{fmtHours(s.paid_hours)} {tr("h")}</div>
          </div>
        );
      })}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "9px 0", borderTop: `1px solid ${C.border}`, fontSize: 13, fontWeight: 700 }}>
        <span>{tr("total")}</span><span style={{ fontFamily: "'JetBrains Mono', monospace", whiteSpace: "nowrap" }}>{fmtHours(total)} {tr("h")}</span>
      </div>
    </div>
  );
}
function MyPayCard({ rows, shifts, t, lang }) {
  const [open, setOpen] = useState(() => new Set(["latest"]));
  const toggle = k => setOpen(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const tr = payT(lang);
  const linkBtn = { background: "none", border: "none", padding: 0, color: C.accent, fontWeight: 600, fontSize: 12, cursor: "pointer", fontFamily: "inherit", textAlign: "left" };
  const box = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 24, marginBottom: 18 };
  const label = { fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600 };
  const title = tr("title");
  if (rows === null) return <div style={box}><div style={{ fontWeight: 700, fontSize: 15 }}>{title}</div><div style={{ color: C.textMuted, fontSize: 13, marginTop: 8 }}>{(t && t.loading) || "Loading..."}</div></div>;
  if (!rows.length) return <div style={box}><div style={{ fontWeight: 700, fontSize: 15 }}>{title}</div><div style={{ color: C.textMuted, fontSize: 13, marginTop: 8 }}>{tr("none")}</div></div>;
  const latest = rows[0];
  const ending = r => tr(r.period_weeks === 2 ? "fortnight" : "week", { d: fmtPayDate(r.week_end, lang) });
  return (
    <div style={box}>
      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{title}</div>
      <div style={{ color: C.textMuted, fontSize: 12, marginBottom: 16 }}>{ending(latest)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, marginBottom: 18 }}>
        {[[tr("worked"), fmtHours(latest.hours_worked), C.text, false], [tr("paid"), fmtHours(latest.hours_paid), C.text, false], [tr("gross"), fmtGross(latest.gross_pay), C.green, true]].map(([k, v, col, wide]) =>
          <div key={k} style={{ background: C.surfaceAlt, borderRadius: 10, padding: "12px 14px", minWidth: 0, gridColumn: wide ? "1 / -1" : "auto" }}><div style={{ ...label, fontSize: 10, overflowWrap: "break-word" }}>{k}</div><div style={{ fontSize: wide ? 26 : 22, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", marginTop: 4, color: col, whiteSpace: "nowrap" }}>{v}</div></div>)}
      </div>
      {shifts !== undefined && <div style={{ marginTop: -8, marginBottom: 18 }}>
        <button onClick={() => toggle("latest")} style={linkBtn}>{open.has("latest") ? tr("hideDaily") : tr("showDaily")}</button>
        {open.has("latest") && (shifts === null ? <div style={{ fontSize: 12, color: C.textMuted, padding: "8px 0" }}>{(t && t.loading) || "Loading..."}</div> : <ShiftBreakdown shifts={shiftsFor(shifts, latest)} total={latest.hours_worked} lang={lang} />)}
      </div>}
      {rows.length > 1 && <div>
        <div style={{ ...label, marginBottom: 6 }}>{tr("earlier")}</div>
        {rows.slice(1).map((r, i) => { const k = `${r.week_end}-${r.period_weeks}`; return <div key={k} style={{ padding: "10px 0", borderTop: `1px solid ${C.border}` }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div style={{ minWidth: 0 }}><div style={{ fontSize: 13 }}>{ending(r)}</div><div style={{ fontSize: 12, color: C.textMuted, marginTop: 2 }}>{tr("wp", { w: fmtHours(r.hours_worked), p: fmtHours(r.hours_paid) })}</div>
              {shifts !== undefined && <button onClick={() => toggle(k)} style={{ ...linkBtn, marginTop: 4 }}>{open.has(k) ? tr("hideDays") : tr("showDays")}</button>}</div>
            <div style={{ fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", fontSize: 14, whiteSpace: "nowrap" }}>{fmtGross(r.gross_pay)}</div>
          </div>
          {open.has(k) && shifts && <ShiftBreakdown shifts={shiftsFor(shifts, r)} total={r.hours_worked} lang={lang} />}
        </div>; })}
      </div>}
      <div style={{ color: C.textDim, fontSize: 11, marginTop: 14 }}>{tr("note")}</div>
    </div>
  );
}

// ═══════ MAIN APP ═══════
// ── Personal & compliance (managers only) ──
// Same fields, same columns and same private 'rtw-docs' bucket as the Harvest
// app's Employees › Personal & compliance section, so an edit in either app
// shows in the other. Saved with a direct update of just these columns
// (app_save_employee doesn't touch them), mirroring Harvest exactly.
const RTW_TYPES = [["Passport","Passport"],["Share code","Share code"],["BRP","BRP (Biometric Residence Permit)"],["Settled status","Settled / pre-settled status"],["Birth certificate + NI","Birth certificate + NI"],["Right to work check","Right to work check"],["Other","Other"]];
function ComplianceCard({ emp, onSaved }) {
  const blank = () => ({ email: emp.email || "", companyId: emp.companyId || "", nationality: emp.nationality || "", rtwProofType: emp.rtwProofType || "", rtwProofNotes: emp.rtwProofNotes || "", rtwReviewDate: emp.rtwReviewDate || "" });
  const [form, setForm] = useState(blank);
  const [companies, setCompanies] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [docPath, setDocPath] = useState(emp.rtwProofFilePath || "");
  const [docBusy, setDocBusy] = useState(false);
  const [docMsg, setDocMsg] = useState(null);
  useEffect(() => { let on = true; supabase.from("companies").select("id, name, is_active").order("name").then(({ data }) => { if (on) setCompanies(data || []); }); return () => { on = false; }; }, []);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(blank());

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const patch = { email: form.email.trim() || null, company_id: form.companyId || null, nationality: form.nationality.trim() || null, rtw_proof_type: form.rtwProofType || null, rtw_proof_notes: form.rtwProofNotes.trim() || null, rtw_review_date: form.rtwReviewDate || null };
      const { error } = await supabase.from("employees").update(patch).eq("id", emp.id);
      if (error) throw error;
      setMsg("✓ Saved"); setTimeout(() => setMsg(null), 2000);
      onSaved && onSaved();
    } catch (e) { setMsg("Save failed: " + (e.message || e)); }
    finally { setBusy(false); }
  };

  const upload = async (ev) => {
    const file = ev.target.files && ev.target.files[0]; ev.target.value = "";
    if (!file) return;
    setDocBusy(true); setDocMsg(null);
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("File is larger than 10 MB. Scan at a lower resolution or compress it.");
      const ok = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];
      if (file.type && !ok.includes(file.type)) throw new Error("Unsupported file type. Use PDF, JPG, PNG, WEBP or HEIC.");
      const safe = (file.name || "document").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
      const path = `${emp.id}/${Date.now()}_${safe}`;
      const { error: upErr } = await supabase.storage.from("rtw-docs").upload(path, file, { upsert: false });
      if (upErr) throw upErr;
      const { error: dbErr } = await supabase.from("employees").update({ rtw_proof_file_path: path }).eq("id", emp.id);
      if (dbErr) { try { await supabase.storage.from("rtw-docs").remove([path]); } catch { /* best effort */ } throw dbErr; }
      if (docPath && docPath !== path) { try { await supabase.storage.from("rtw-docs").remove([docPath]); } catch { /* best effort */ } }
      setDocPath(path); setDocMsg("✓ Document uploaded"); setTimeout(() => setDocMsg(null), 2500);
      onSaved && onSaved();
    } catch (e) { setDocMsg("Upload failed: " + (e.message || e)); }
    finally { setDocBusy(false); }
  };
  const view = async () => {
    // Open the tab synchronously so phone browsers don't block it as a pop-up.
    const w = window.open("", "_blank");
    setDocBusy(true); setDocMsg(null);
    try {
      const { data, error } = await supabase.storage.from("rtw-docs").createSignedUrl(docPath, 600);
      if (error) throw error;
      if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
    } catch (e) { if (w) w.close(); setDocMsg("View failed: " + (e.message || e)); }
    finally { setDocBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm("Remove this right-to-work document? The file will be permanently deleted.")) return;
    setDocBusy(true); setDocMsg(null);
    try {
      const { error: rmErr } = await supabase.storage.from("rtw-docs").remove([docPath]);
      if (rmErr) throw rmErr;
      const { error: dbErr } = await supabase.from("employees").update({ rtw_proof_file_path: null }).eq("id", emp.id);
      if (dbErr) throw dbErr;
      setDocPath(""); setDocMsg("Document removed"); setTimeout(() => setDocMsg(null), 2500);
      onSaved && onSaved();
    } catch (e) { setDocMsg("Delete failed: " + (e.message || e)); }
    finally { setDocBusy(false); }
  };

  // Review-date reminder: overdue, or due within 30 days.
  let review = null;
  if (emp.rtwReviewDate) {
    const days = Math.round((new Date(emp.rtwReviewDate + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
    if (days < 0) review = { c: C.red, bg: C.redSoft, t: `Right-to-work review overdue by ${-days} day${days === -1 ? "" : "s"}` };
    else if (days <= 30) review = { c: C.amber, bg: C.amberSoft, t: days === 0 ? "Right-to-work review due today" : `Right-to-work review due in ${days} day${days === 1 ? "" : "s"}` };
  }

  const card = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 24 };
  const inp = { width: "100%", padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit" };
  const lbl = { display: "block", fontSize: 11, color: C.textMuted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600 };
  const btn = (c, bg) => ({ padding: "7px 13px", borderRadius: 7, border: `1px solid ${c}`, background: bg, color: c, fontSize: 12, fontWeight: 600, cursor: docBusy ? "not-allowed" : "pointer", opacity: docBusy ? 0.6 : 1 });
  const curCo = companies.find(c => c.id === form.companyId);
  return (<div style={{ ...card, marginTop: 18 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
      <div><div style={{ fontWeight: 700, fontSize: 15 }}>Personal &amp; compliance</div><div style={{ color: C.textMuted, fontSize: 12, marginTop: 2 }}>🔒 Managers only · shared with the Harvest app</div></div>
      {review && <span style={{ padding: "4px 10px", borderRadius: 99, fontSize: 11, fontWeight: 600, color: review.c, background: review.bg }}>⚠ {review.t}</span>}
    </div>
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
      <div><label style={lbl}>Email</label><input type="email" value={form.email} onChange={set("email")} placeholder="name@example.com" style={inp} /></div>
      <div><label style={lbl}>Company</label><select value={form.companyId} onChange={set("companyId")} style={inp}><option value="">— none —</option>{companies.filter(c => c.is_active !== false || c.id === form.companyId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}{form.companyId && !curCo && companies.length > 0 && <option value={form.companyId}>(unknown company)</option>}</select></div>
      <div><label style={lbl}>Nationality</label><input value={form.nationality} onChange={set("nationality")} placeholder="e.g. British, Kenyan" style={inp} /></div>
      <div><label style={lbl}>Right-to-work proof type</label><select value={form.rtwProofType} onChange={set("rtwProofType")} style={inp}><option value="">— not recorded —</option>{RTW_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}{form.rtwProofType && !RTW_TYPES.some(([v]) => v === form.rtwProofType) && <option value={form.rtwProofType}>{form.rtwProofType}</option>}</select></div>
      <div><label style={lbl}>Right-to-work review date</label><input type="date" value={form.rtwReviewDate} onChange={set("rtwReviewDate")} style={inp} /></div>
      <div style={{ gridColumn: "1 / -1" }}><label style={lbl}>Right-to-work notes</label><input value={form.rtwProofNotes} onChange={set("rtwProofNotes")} placeholder="e.g. Share code ABC-DEF-123, valid to 2027-04-15" style={inp} /></div>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
      <button onClick={save} disabled={busy || !dirty} style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: busy || !dirty ? "default" : "pointer", opacity: busy || !dirty ? 0.45 : 1 }}>{busy ? "Saving…" : "Save"}</button>
      {dirty && !busy && <button onClick={() => setForm(blank())} style={{ padding: "9px 14px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontSize: 13, cursor: "pointer" }}>Undo changes</button>}
      {msg && <span style={{ fontSize: 12, color: msg.startsWith("✓") ? C.green : C.red }}>{msg}</span>}
    </div>
    <div style={{ marginTop: 16, padding: "12px 14px", background: C.surfaceAlt, border: `1px solid ${C.border}`, borderRadius: 10 }}>
      <div style={{ ...lbl, marginBottom: 8 }}>Right-to-work document</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {docPath ? <>
          <span style={{ fontSize: 13, color: C.green, marginRight: 4 }}>📄 Document on file</span>
          <button type="button" onClick={view} disabled={docBusy} style={btn(C.accent, C.accentSoft)}>View</button>
          <label style={btn(C.textMuted, "transparent")}>Replace<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*" onChange={upload} disabled={docBusy} style={{ display: "none" }} /></label>
          <button type="button" onClick={remove} disabled={docBusy} style={btn(C.red, C.redSoft)}>Remove</button>
        </> : <>
          <span style={{ fontSize: 13, color: C.textMuted, marginRight: 4 }}>No document uploaded</span>
          <label style={btn(C.green, C.greenSoft)}>{docBusy ? "Uploading…" : "⬆ Upload document"}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*" onChange={upload} disabled={docBusy} style={{ display: "none" }} /></label>
        </>}
        {docMsg && <span style={{ fontSize: 12, color: docMsg.startsWith("✓") || docMsg === "Document removed" ? C.green : C.red }}>{docMsg}</span>}
      </div>
      <div style={{ fontSize: 11, color: C.textDim, marginTop: 8, lineHeight: 1.5 }}>PDF, JPG, PNG, WEBP or HEIC · max 10 MB · stored privately; the view link expires after 10 minutes. Uploads save straight away.</div>
    </div>
  </div>);
}

export default function App() {
  const { emps, setEmps, saveEmp, deleteEmp, loaded: eL, refresh: refreshEmps } = useEmployees();
  const { docs, setDocs, saveDoc, deleteDoc, loaded: dL, refresh: refreshDocs } = useDocs();
  const { obDocs, loaded: obDL, refresh: refreshObDocs } = useOnboardingDocs();
  const { subs: obSubs, loaded: obSL, saveSub: saveObSub, refresh: refreshObSubs } = useOnboardingSubs();
  const { audits, loaded: auL, saveAudit, deleteAudit, refresh: refreshAudits } = useAudits();
  const [lang, setLang] = useLang();

  const [auth, setAuth] = useState(null);
  const [pin, setPin] = useState(""); const [loginUser, setLoginUser] = useState(""); const [lErr, setLErr] = useState("");
  const [recovering, setRecovering] = useState(() => { try { return isRecoveryLink(); } catch { return false; } });
  const [newPw, setNewPw] = useState(""); const [newPw2, setNewPw2] = useState(""); const [pwMsg, setPwMsg] = useState(""); const [pwBusy, setPwBusy] = useState(false);
  useEffect(() => onPasswordRecovery(() => setRecovering(true)), []);
  const [mgrMode, setMgrMode] = useState(false); const [mgrEmail, setMgrEmail] = useState(""); const [mgrPw, setMgrPw] = useState(""); const [mgrBusy, setMgrBusy] = useState(false);
  const [myPay, setMyPay] = useState(null);
  const [myShifts, setMyShifts] = useState(null);
  const [mySubs, setMySubs] = useState([]);
  // The signed-in manager's/supervisor's own staff record (matched by login email), or null.
  const [myStaffId, setMyStaffId] = useState(null);
  const loadMySubs = useCallback(async () => {
    try { const { data } = await supabase.rpc("pt_my_onboarding"); setMySubs(Array.isArray(data) ? data : []); } catch { setMySubs([]); }
  }, []);
  useEffect(() => {
    if (auth?.role !== "manager" && auth?.role !== "supervisor") { setMySubs([]); setMyStaffId(null); return; }
    let live = true;
    supabase.rpc("pt_my_staff_id").then(({ data }) => { if (live) setMyStaffId(typeof data === "string" && data ? data : null); }, () => { if (live) setMyStaffId(null); });
    loadMySubs();
    return () => { live = false; };
  }, [auth?.role, auth?.email, loadMySubs]);
  useEffect(() => {
    if (auth?.role !== "supervisor") return;
    let live = true;
    setMyPay(null);
    supabase.rpc("pt_my_pay").then(({ data }) => { if (live) setMyPay(Array.isArray(data) ? data : []); }, () => { if (live) setMyPay([]); });
    setMyShifts(null);
    supabase.rpc("pt_my_shifts").then(({ data }) => { if (live) setMyShifts(Array.isArray(data) ? data : []); }, () => { if (live) setMyShifts([]); });
    return () => { live = false; };
  }, [auth?.role]);
  const [empRecord, setEmpRecord] = useState(null); const [empSubs, setEmpSubs] = useState([]); const [empCreds, setEmpCreds] = useState(null); const [obRedo, setObRedo] = useState(null);
  const [view, setView] = useState("dashboard"); const [selId, setSelId] = useState(null);
  const [search, setSearch] = useState(""); const [sigDocId, setSigDocId] = useState(null); const [viewSig, setViewSig] = useState(null);
  const [showAE, setShowAE] = useState(false); const [showAD, setShowAD] = useState(false); const [showAP, setShowAP] = useState(false); const [showAssign, setShowAssign] = useState(null);
  const [showEditEmp, setShowEditEmp] = useState(false);
  const [editName, setEditName] = useState(""); const [editUsername, setEditUsername] = useState(""); const [editRole, setEditRole] = useState(""); const [editPin, setEditPin] = useState(""); const [editAccType, setEditAccType] = useState("employee"); const [editEmpType, setEditEmpType] = useState("permanent"); const [editStartDate, setEditStartDate] = useState(""); const [editEndDate, setEditEndDate] = useState(""); const [editPhone, setEditPhone] = useState("");
  const [nN, sNN] = useState(""); const [nR, sNR] = useState("picker"); const [nP, sNP] = useState(""); const [nSD, sNSD] = useState(todayDate()); const [nTP, sNTP] = useState(true); const [nUN, sNUN] = useState(""); const [nRole, sNRole] = useState("employee");
  const [nDN, sNDN] = useState(""); const [nDT, sNDT] = useState("sop"); const [nDU, sNDU] = useState(""); const [nDC, sNDC] = useState(""); const [nRM, sNRM] = useState("12"); const [nFields, sNFields] = useState([]); const [savingDoc, setSavingDoc] = useState(false);
  const [nPR, sNPR] = useState(""); const [nPD, sNPD] = useState(todayDate()); const [nPW, sNPW] = useState("");
  const [obOpenDocId, setObOpenDocId] = useState(null); const [obReviewId, setObReviewId] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [seasonEmpId, setSeasonEmpId] = useState(null); const [seasonWeek, setSeasonWeek] = useState("1"); const [seasonEnd, setSeasonEnd] = useState(""); const [seasonBusy, setSeasonBusy] = useState(false); const [seasonErr, setSeasonErr] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [selAuditId, setSelAuditId] = useState(null); const [showAddAudit, setShowAddAudit] = useState(false);
  const [naTitle, setNaTitle] = useState(""); const [naDate, setNaDate] = useState("");
  const [auditFilterSec, setAuditFilterSec] = useState("all"); const [auditFilterScheme, setAuditFilterScheme] = useState("all");
  const [exportScope, setExportScope] = useState("all");
  const [pdfBusy, setPdfBusy] = useState(false);
  const runCompliancePDF = async (list, single = false) => {
    if (pdfBusy) return; setPdfBusy(true);
    try { await exportCompliancePDF(list, docs, obDocs, obSubs, single); }
    catch (e) { console.error(e); alert("Couldn't build the PDF: " + (e.message || e)); }
    finally { setPdfBusy(false); }
  };
  const [evDraft, setEvDraft] = useState({ itemId: null, label: "", url: "" });

  const [empTypeFilter, setEmpTypeFilter] = useState("all");
  const [nET, sNET] = useState("permanent"); const [nED, sNED] = useState(""); const [nPH, sNPH] = useState("");

  // Auto-refresh data every 30 seconds so changes show up across devices
  useEffect(() => {
    const interval = setInterval(() => { refreshEmps(auth?.role); refreshDocs(); refreshObSubs(auth?.role); refreshAudits(); }, 30000);
    return () => clearInterval(interval);
  }, [refreshEmps, refreshDocs, refreshObSubs, refreshAudits, auth?.role]);

  // Managers and supervisors sign in with a real Supabase account. Their role
  // (full manager vs limited supervisor) comes from their own staff record,
  // matched by email. Employees use the username+PIN path below and never create
  // a session, so this leaves them untouched.
  useEffect(() => {
    let alive = true;
    const applySession = async (u) => {
      if (!u) { setAuth(a => (a && (a.role === "manager" || a.role === "supervisor" || a.role === "none")) ? null : a); return; }
      // Role comes from the database, never from a client-side default. A signed-in
      // account that is neither a manager nor the supervisor gets no access.
      let role = null;
      try {
        const { data } = await supabase.rpc("app_my_role");
        role = data || null; // 'manager' | 'supervisor' | null
      } catch {}
      if (!alive) return;
      if (role === "manager" || role === "supervisor") {
        setAuth({ role, id: null, email: u.email });
        refreshEmps(role); refreshDocs(); refreshObSubs(role);
      } else {
        setAuth({ role: "none", id: null, email: u.email });
      }
    };
    getUser().then(u => { if (alive && u) applySession(u); });
    // supabase-js holds an internal auth lock while this callback runs; querying
    // the database inside it deadlocks every other request and leaves the app
    // stuck on "Loading...". Defer to a macrotask so the lock is released first.
    const unsub = onAuthChange(u => { setTimeout(() => { if (alive) applySession(u); }, 0); });
    return () => { alive = false; unsub && unsub(); };
  }, [refreshEmps, refreshDocs, refreshObSubs]);

  const t = T[lang] || T.en;
  const loaded = eL && dL && obDL && obSL && auL;
  const isEmp = auth?.role === "employee";
  const empSelf = isEmp ? empRecord : null;
  const sel = emps.find(e => e.id === selId);
  const authUser = auth ? emps.find(e => e.id === auth.id) : null;

  const managerSignOut = async () => { try { await signOut(); } catch {} setAuth(null); setEmpRecord(null); setEmpSubs([]); setEmpCreds(null); };
  const empSignOut = () => { setAuth(null); setEmpRecord(null); setEmpSubs([]); setEmpCreds(null); setObRedo(null); setMyPay(null); setMyShifts(null); };
  const mgrLogin = async () => {
    setLErr(""); setMgrBusy(true);
    try { await signIn(mgrEmail, mgrPw); setMgrEmail(""); setMgrPw(""); }
    catch { setLErr("Email or password not recognised."); }
    finally { setMgrBusy(false); }
  };

  const login = async () => {
    setLErr("");
    const trimUser = loginUser.trim().toLowerCase();
    if (!trimUser || !pin) { setLErr(t.pinError); return; }
    const { data } = await supabase.rpc("pt_emp_login", { p_username: trimUser, p_pin: pin });
    const row = Array.isArray(data) ? data[0] : null;
    if (row) {
      setEmpRecord({
        id: row.id, name: row.name, role: row.role, accountType: row.account_type,
        pickHistory: row.pick_history || [], docChecks: row.doc_checks || {},
        notes: row.notes || "", trackPickRate: row.track_pick_rate !== false
      });
      setEmpCreds({ username: trimUser, pin });
      try {
        const { data: obs } = await supabase.rpc("pt_emp_onboarding", { p_username: trimUser, p_pin: pin });
        setEmpSubs(Array.isArray(obs) ? obs : []);
      } catch { setEmpSubs([]); }
      setMyPay(null);
      supabase.rpc("pt_emp_pay", { p_username: trimUser, p_pin: pin }).then(({ data }) => setMyPay(Array.isArray(data) ? data : []), () => setMyPay([]));
      setMyShifts(null);
      supabase.rpc("pt_emp_shifts", { p_username: trimUser, p_pin: pin }).then(({ data }) => setMyShifts(Array.isArray(data) ? data : []), () => setMyShifts([]));
      setAuth({ role: "employee", id: row.id });
      setPin(""); setLoginUser(""); return;
    }
    setLErr(t.pinError);
  };
  const isManager = auth?.role === "manager";
  const isSupervisor = auth?.role === "supervisor";
  const [signoffBusy, setSignoffBusy] = useState(null);
  const isAdmin = isManager || isSupervisor;

  const updE = useCallback((id, updates) => {
    setEmps(prev => {
      const next = prev.map(e => e.id === id ? { ...e, ...updates } : e);
      const updated = next.find(e => e.id === id);
      if (updated) saveEmp(updated);
      return next;
    });
  }, [setEmps, saveEmp]);

  const addE = async () => {
    if (!nN.trim() || !nP.trim()) return;
    const emp = { id: "e" + Date.now(), name: nN.trim(), role: nR, pin: nP.trim(), username: nUN.trim().toLowerCase(), accountType: nRole, employmentType: nET, phone: nPH.trim(), startDate: nSD, endDate: nET === "seasonal" ? nED : "", pickHistory: [], docChecks: {}, notes: "", privateNotes: "", trackPickRate: nTP };
    await saveEmp(emp); sNN(""); sNR("picker"); sNP(""); sNSD(todayDate()); sNTP(true); sNUN(""); sNRole("employee"); sNET("permanent"); sNED(""); sNPH(""); setShowAE(false);
  };
  const remE = async (id) => { await deleteEmp(id); if (selId === id) { setSelId(null); setView("employees"); } };
  const addD = async () => {
    if (!nDN.trim() || savingDoc) return;
    const cfields = nDT === "contract" ? nFields.filter(f => (f.label || "").trim()) : [];
    const doc = { id: "d" + Date.now(), name: nDN.trim(), type: nDT, url: nDU.trim(), assignedTo: ["all"], contractText: nDT === "contract" ? nDC : "", reviewMonths: nDT === "sop" ? parseInt(nRM) || 12 : 0, fields: cfields, translations: {} };
    if (nDT === "contract" && nDC.trim()) {
      setSavingDoc(true);
      try { doc.translations = await buildTranslations(nDC, cfields); } catch (e) { console.error("Pre-translate failed", e); }
      setSavingDoc(false);
    }
    await saveDoc(doc); sNDN(""); sNDT("sop"); sNDU(""); sNDC(""); sNRM("12"); sNFields([]); setShowAD(false);
  };
  const remD = async (did) => {
    await deleteDoc(did);
    // Also clean up doc references in employees
    emps.forEach(async (e) => { if (e.docChecks[did]) { const nc = { ...e.docChecks }; delete nc[did]; await saveEmp({ ...e, docChecks: nc }); } });
    refreshEmps();
  };
  const toggleAssign = async (docId, empId) => {
    const doc = docs.find(d => d.id === docId); if (!doc) return;
    let a = [...(doc.assignedTo || [])];
    if (empId === "all") { a = a.includes("all") ? [] : ["all"]; }
    else { a = a.filter(x => x !== "all"); if (a.includes(empId)) a = a.filter(x => x !== empId); else a.push(empId); }
    await saveDoc({ ...doc, assignedTo: a });
  };
  const openAddWeek = (emp) => {
    const h = emp?.pickHistory || [];
    const next = h.length ? Math.max(...h.map(p => parseInt(p.wk) || 0)) + 1 : (emp?.pickStartWeek || 1);
    sNPW(String(next)); setShowAP(true);
  };
  const openRestore = (emp) => { setSeasonEmpId(emp.id); setSeasonWeek("1"); setSeasonEnd(""); setSeasonErr(""); };
  const restoreAsIs = async () => { const emp = emps.find(e => e.id === seasonEmpId); if (emp) await saveEmp({ ...emp, archived: false }); setSeasonEmpId(null); };
  const startNewSeason = async () => {
    const w = parseInt(seasonWeek);
    if (isNaN(w) || w < 1) { setSeasonErr("Starting week must be 1 or more."); return; }
    setSeasonBusy(true); setSeasonErr("");
    const { error } = await supabase.rpc("pt_start_new_season", { p_emp_id: seasonEmpId, p_start_week: w, p_end_date: seasonEnd || "" });
    setSeasonBusy(false);
    if (error) { setSeasonErr(error.message || "Could not start new season."); return; }
    await refreshEmps(); await refreshObSubs(); setSeasonEmpId(null);
  };
  const addPk = async () => {
    const r = parseFloat(nPR); const w = parseInt(nPW);
    if (isNaN(r) || r < 0 || r > 35 || !selId || isNaN(w) || w < 1) return;
    const emp = emps.find(e => e.id === selId); if (!emp) return;
    await saveEmp({ ...emp, pickHistory: [...emp.pickHistory, { date: nPD, wk: w, rate: r }].sort((a, b) => a.date.localeCompare(b.date)) });
    sNPR(""); sNPD(todayDate()); sNPW(""); setShowAP(false);
  };
  // Apply a document check (SOP review / contract sign / open). Employees go
  // through the PIN-gated function so they can only ever touch their own record;
  // managers and supervisors write directly.
  // Managers/supervisors acting on their OWN record (My documents).
  const isSelfStaff = (empId) => !!auth && auth.role !== "employee" && !!myStaffId && empId === myStaffId;
  const applyDocCheck = async (empId, docId, check) => {
    if (isSelfStaff(empId)) {
      await supabase.rpc("pt_my_sign", { p_doc_id: docId, p_check: check });
      await refreshEmps();
      return;
    }
    if (auth?.role === "employee" && empCreds) {
      const { data } = await supabase.rpc("pt_emp_sign", { p_username: empCreds.username, p_pin: empCreds.pin, p_doc_id: docId, p_check: check });
      if (data) setEmpRecord(r => r ? { ...r, docChecks: data } : r);
      return;
    }
    const emp = emps.find(e => e.id === empId); if (!emp) return;
    await saveEmp({ ...emp, docChecks: { ...emp.docChecks, [docId]: check } });
  };
  const nameFor = (empId) => (auth?.role === "employee" ? empRecord?.name : emps.find(e => e.id === empId)?.name) || "";
  const checksFor = (empId) => (auth?.role === "employee" ? (empRecord?.docChecks || {}) : (emps.find(e => e.id === empId)?.docChecks || {}));
  const reviewSOP = async (empId, docId) => {
    await applyDocCheck(empId, docId, { date: todayDate(), dateTime: nowDateTime(), sig: null, signedBy: nameFor(empId) });
  };
  const signContract = async (empId, docId, sigData, typedName, fieldValues) => {
    await applyDocCheck(empId, docId, { date: todayDate(), dateTime: nowDateTime(), sig: sigData, signedBy: nameFor(empId), typedName, fieldValues: fieldValues || {}, status: "signed", signedConfirmedAt: nowDateTime() });
    setSigDocId(null);
  };
  // Contract: employee opens Adobe link → auto-mark as "opened"
  const openContractLink = async (empId, docId, url) => {
    if (!checksFor(empId)[docId]) {
      await applyDocCheck(empId, docId, { date: todayDate(), dateTime: nowDateTime(), sig: null, signedBy: nameFor(empId), status: "opened" });
    }
    window.open(url, "_blank");
  };
  // Manager marks contract as signed (after confirming in Adobe)
  const markContractSigned = async (empId, docId) => {
    const emp = emps.find(e => e.id === empId); if (!emp) return;
    const existing = emp.docChecks[docId] || {};
    await saveEmp({ ...emp, docChecks: { ...emp.docChecks, [docId]: { ...existing, date: existing.date || todayDate(), dateTime: existing.dateTime || nowDateTime(), signedBy: existing.signedBy || emp.name, status: "signed", signedConfirmedAt: nowDateTime() } } });
  };

  // Onboarding functions
  const submitOnboardingDoc = async (empId, docId, answers, sigPng) => {
    const doc = obDocs.find(d => d.id === docId);
    const flags = doc ? computeFlags(doc, answers) : [];
    if (isSelfStaff(empId)) {
      await supabase.rpc("pt_my_submit_onboarding", { p_document_id: docId, p_answers: answers, p_signature: sigPng, p_flags: flags });
      await loadMySubs();
      if (auth?.role === "manager") refreshObSubs();
      setObOpenDocId(null); setObRedo(null);
      return;
    }
    if (auth?.role === "employee" && empCreds) {
      await supabase.rpc("pt_emp_submit_onboarding", { p_username: empCreds.username, p_pin: empCreds.pin, p_document_id: docId, p_answers: answers, p_signature: sigPng, p_flags: flags });
      try { const { data: obs } = await supabase.rpc("pt_emp_onboarding", { p_username: empCreds.username, p_pin: empCreds.pin }); setEmpSubs(Array.isArray(obs) ? obs : []); } catch {}
      setObOpenDocId(null); setObRedo(null);
      return;
    }
    const status = flags.length > 0 ? "flagged" : "submitted";
    await saveObSub({
      id: `ob_${empId}_${docId}`,
      employee_id: empId,
      document_id: docId,
      answers,
      signature_png: sigPng,
      status,
      flag_reasons: flags,
      submitted_at: new Date().toISOString()
    });
    setObOpenDocId(null);
  };

  const approveOnboardingSub = async (subId, notes, mgrSigPng) => {
    const sub = obSubs.find(s => s.id === subId);
    if (!sub) return;
    await saveObSub({ ...sub, status: "approved", manager_notes: notes, manager_signature_png: mgrSigPng, reviewed_at: new Date().toISOString(), reviewed_by: "manager" });
    setObReviewId(null);
  };

  const rejectOnboardingSub = async (subId, notes) => {
    const sub = obSubs.find(s => s.id === subId);
    if (!sub) return;
    await saveObSub({ ...sub, status: "rejected", manager_notes: notes, reviewed_at: new Date().toISOString(), reviewed_by: "manager" });
    setObReviewId(null);
  };

  // ── Audit handlers ──
  const auditCtx = { emps, docs, obSubs };
  const addAudit = async () => {
    const audit = {
      id: "a" + Date.now(), scheme: "unified",
      title: naTitle.trim() || `Compliance Audit ${new Date().getFullYear()}`,
      auditDate: naDate || "", status: "planning", items: buildAuditItems(),
    };
    await saveAudit(audit);
    setNaTitle(""); setNaDate(""); setShowAddAudit(false);
    setSelAuditId(audit.id); setView("auditDetail");
  };
  const updateAuditItem = async (auditId, itemId, updates) => {
    const audit = audits.find(a => a.id === auditId); if (!audit) return;
    await saveAudit({ ...audit, items: audit.items.map(i => i.id === itemId ? { ...i, ...updates } : i) });
  };
  const cycleAuditStatus = (auditId, item) => {
    const idx = AUDIT_STAT_ORDER.indexOf(item.status || "not_started");
    const next = AUDIT_STAT_ORDER[(idx + 1) % AUDIT_STAT_ORDER.length];
    updateAuditItem(auditId, item.id, { status: next });
  };
  const addAuditEvidence = async (auditId, itemId) => {
    if (!evDraft.url.trim() && !evDraft.label.trim()) return;
    const audit = audits.find(a => a.id === auditId); if (!audit) return;
    const item = audit.items.find(i => i.id === itemId); if (!item) return;
    const entry = evDraft.url.trim()
      ? { type: "link", label: evDraft.label.trim() || "Evidence", url: evDraft.url.trim() }
      : { type: "note", text: evDraft.label.trim() };
    await updateAuditItem(auditId, itemId, { evidence: [...(item.evidence || []), entry] });
    setEvDraft({ itemId, label: "", url: "" });
  };
  const removeAuditEvidence = async (auditId, itemId, idx) => {
    const audit = audits.find(a => a.id === auditId); if (!audit) return;
    const item = audit.items.find(i => i.id === itemId); if (!item) return;
    await updateAuditItem(auditId, itemId, { evidence: (item.evidence || []).filter((_, i) => i !== idx) });
  };
  const removeAudit = async (id) => { await deleteAudit(id); if (selAuditId === id) { setSelAuditId(null); setView("audits"); } };

  const getEmpObProgress = (empId) => {
    const myDocs = obDocs.filter(d => obDocAppliesTo(d, empId));
    if (!myDocs.length) return { total: 0, done: 0, pct: 0, hasFlagged: false };
    const myIds = new Set(myDocs.map(d => d.id));
    const empSubs = obSubs.filter(s => s.employee_id === empId && myIds.has(s.document_id));
    const approved = empSubs.filter(s => s.status === "approved").length;
    const flagged = empSubs.some(s => s.status === "flagged");
    return { total: myDocs.length, done: approved, pct: Math.round((approved / myDocs.length) * 100), hasFlagged: flagged };
  };

  const openEditEmp = (emp) => {
    setEditName(emp.name); setEditUsername(emp.username || ""); setEditRole(emp.role); setEditPin(emp.pin);
    setEditAccType(emp.accountType || "employee"); setEditEmpType(emp.employmentType || "permanent");
    setEditStartDate(emp.startDate || ""); setEditEndDate(emp.endDate || ""); setEditPhone(emp.phone || "");
    setShowEditEmp(true);
  };
  const saveEditEmp = async () => {
    if (!sel || !editName.trim() || !editPin.trim()) return;
    await saveEmp({ ...sel, name: editName.trim(), username: editUsername.trim().toLowerCase(), role: editRole, pin: editPin.trim(), accountType: editAccType, employmentType: editEmpType, phone: editPhone.trim(), startDate: editStartDate, endDate: editEmpType === "seasonal" ? editEndDate : sel.endDate });
    setShowEditEmp(false);
  };

  const nb = a => ({ padding: "9px 16px", borderRadius: 8, border: "none", background: a ? C.accentSoft : "transparent", color: a ? C.accent : C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" });
  const card = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 24 };
  const inp = { width: "100%", padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit" };
  const lbl = { display: "block", fontSize: 11, color: C.textMuted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600 };

  const EmpDocItem = ({ doc, emp, isMgr }) => {
    const chk = emp.docChecks[doc.id]; const done = !!chk;
    const isContract = doc.type === "contract";
    const [confirmCheck, setConfirmCheck] = useState(false);
    const contractStatus = chk?.status;
    const isOpened = contractStatus === "opened";
    const isSigned = contractStatus === "signed";
    // SOP review status
    const reviewStatus = !isContract && done ? getReviewStatus(chk, doc.reviewMonths || 12) : null;
    const isOverdue = reviewStatus === "overdue";
    const isDueSoon = reviewStatus === "due_soon";
    const needsReReview = isOverdue || isDueSoon;
    // Colors
    const fullyDone = isContract ? isSigned : (done && !isOverdue);
    const bgColor = isOverdue ? C.redSoft : isDueSoon ? C.amberSoft : fullyDone ? C.greenSoft : (isOpened ? C.amberSoft : C.surfaceAlt);
    const borderColor = isOverdue ? "rgba(239,68,68,0.2)" : isDueSoon ? "rgba(234,179,8,0.2)" : fullyDone ? "rgba(34,197,94,0.18)" : (isOpened ? "rgba(234,179,8,0.18)" : C.border);
    // Icon
    const sopIcon = isOverdue ? "🔴" : isDueSoon ? "🟡" : done ? "✅" : "📄";
    return (
      <div style={{ padding: "12px 14px", borderRadius: 10, background: bgColor, border: `1px solid ${borderColor}`, marginBottom: 6 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: confirmCheck ? 12 : 0, flexWrap: "wrap", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: 16, flexShrink: 0 }}>{isContract ? (isSigned ? "✅" : isOpened ? "📨" : "📝") : sopIcon}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: isOverdue ? C.red : isDueSoon ? C.amber : fullyDone ? C.green : (isOpened ? C.amber : C.text) }}>{doc.name}</div>
              {isContract && chk && <div style={{ fontSize: 10, color: C.textMuted, fontFamily: "'JetBrains Mono', monospace", marginTop: 2 }}>
                {isSigned ? <>✅ {t.signed} · {t.confirmedAt || "Confirmed"} {chk.signedConfirmedAt || chk.dateTime}</> :
                 isOpened ? <>📨 {t.opened || "Opened"} {chk.dateTime} · {t.awaitingSignature || "Awaiting signature"}</> : null}
              </div>}
              {isContract && isSigned && chk.fieldValues && Object.keys(chk.fieldValues).length > 0 && <div style={{ fontSize: 10, color: C.textMuted, marginTop: 3 }}>{(doc.fields || []).filter(f => chk.fieldValues[f.id]).map(f => `${f.label}: ${chk.fieldValues[f.id]}`).join(" · ")}</div>}
              {!isContract && done && <div style={{ fontSize: 10, color: isOverdue ? C.red : isDueSoon ? C.amber : C.textMuted, fontFamily: "'JetBrains Mono', monospace", marginTop: 2 }}>
                {t.reviewedAt} {chk.dateTime || chk.date}{isOverdue ? " · ⚠ REVIEW OVERDUE" : isDueSoon ? " · Review due soon" : doc.reviewMonths ? ` · Next review: ${doc.reviewMonths}mo` : ""}
              </div>}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            {!isContract && doc.url && <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ padding: "5px 10px", borderRadius: 6, border: `1px solid ${C.border}`, color: C.accent, fontWeight: 600, fontSize: 11, textDecoration: "none" }}>{t.viewDoc}</a>}
            {isContract && doc.url && !isMgr && <button onClick={() => openContractLink(emp.id, doc.id, doc.url)} style={{ padding: "5px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "transparent", color: C.accent, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{t.openDocument || "Open Document"}</button>}
            {isContract && doc.url && isMgr && <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ padding: "5px 10px", borderRadius: 6, border: `1px solid ${C.border}`, color: C.accent, fontWeight: 600, fontSize: 11, textDecoration: "none" }}>{t.viewDoc}</a>}
            {isContract && isSigned && isManager && <button onClick={() => openCert(doc.name, chk)} style={{ padding: "5px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "transparent", color: C.accent, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>View signed copy</button>}
            {isContract && isOpened && isMgr && isManager && <button onClick={() => markContractSigned(emp.id, doc.id)} style={{ padding: "5px 12px", borderRadius: 6, border: "none", background: C.green, color: "#fff", fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{t.markSigned || "Mark as Signed"}</button>}
            {/* SOP: show review button if not done, or if overdue/due soon for re-review */}
            {!isContract && (!done || needsReReview) && !confirmCheck && !isMgr && <button onClick={() => setConfirmCheck(true)} style={{ padding: "5px 12px", borderRadius: 6, border: "none", background: isOverdue ? C.red : C.accent, color: "#fff", fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{needsReReview ? "Re-review" : t.markReviewed}</button>}
            {isContract && doc.contractText && !isMgr && !isSigned && <button onClick={() => setSigDocId(doc.id)} style={{ padding: "5px 12px", borderRadius: 6, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{t.reviewSign || "Sign Contract"}</button>}
            {isContract && !chk && !isMgr && !doc.url && !doc.contractText && <span style={{ fontSize: 11, color: C.textDim }}>{t.noLink || "No link added"}</span>}
          </div>
        </div>
        {/* SOP checkbox confirmation */}
        {confirmCheck && !done && (<div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
          <label onClick={() => { reviewSOP(emp.id, doc.id); setConfirmCheck(false); }} style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
            <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${C.accent}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}><svg width="14" height="14" viewBox="0 0 14 14" fill="none" opacity={0.3}><path d="M3 7L6 10L11 4" stroke={C.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <div><div style={{ fontSize: 13, fontWeight: 600 }}>{t.confirmReview}</div><div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>{doc.name}</div></div>
          </label>
          <div style={{ textAlign: "right", marginTop: 8 }}><button onClick={() => setConfirmCheck(false)} style={{ padding: "6px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{t.cancel}</button></div>
        </div>)}
      </div>
    );
  };

  if (recovering) {
    const savePw = async () => {
      setPwMsg("");
      if (newPw.length < 8) { setPwMsg("Use at least 8 characters."); return; }
      if (newPw !== newPw2) { setPwMsg("The two passwords don't match."); return; }
      setPwBusy(true);
      try {
        await setNewPassword(newPw);
        try { window.history.replaceState(null, "", window.location.pathname); } catch {}
        setNewPw(""); setNewPw2(""); setRecovering(false);
      } catch (e) { setPwMsg(e?.message || "Couldn't save the password. Please try again."); }
      setPwBusy(false);
    };
    const box = { width: "100%", padding: "11px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 14, outline: "none", boxSizing: "border-box", fontFamily: "inherit", marginBottom: 12 };
    return (<div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, fontFamily: "'DM Sans', sans-serif", color: C.text }}>
      <div style={{ width: "100%", maxWidth: 360, background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 24 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Set a new password</h2>
        <p style={{ color: C.textMuted, fontSize: 13, marginBottom: 16 }}>Choose the password you'll use to sign in to PeopleTrack.</p>
        <input type="password" autoComplete="new-password" placeholder="New password" value={newPw} onChange={e => setNewPw(e.target.value)} style={box} />
        <input type="password" autoComplete="new-password" placeholder="Repeat new password" value={newPw2} onChange={e => setNewPw2(e.target.value)} onKeyDown={e => { if (e.key === "Enter") savePw(); }} style={box} />
        {pwMsg && <div style={{ color: C.red, fontSize: 12, marginBottom: 10 }}>{pwMsg}</div>}
        <button onClick={savePw} disabled={pwBusy} style={{ width: "100%", padding: "11px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer", opacity: pwBusy ? 0.5 : 1 }}>{pwBusy ? "Saving…" : "Save password"}</button>
      </div>
    </div>);
  }
  if (!loaded) return (<div style={{ minHeight: "100vh", background: C.bg, display: "flex", flexDirection: "column", gap: 18, alignItems: "center", justifyContent: "center", color: C.textMuted, fontFamily: "'DM Sans', sans-serif" }}>
    <div>{t.loading || "Loading..."}</div>
    <button onClick={() => window.location.reload()} style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textDim, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Taking too long? Tap to reload</button>
  </div>);

  // ═══════ LOGIN ═══════
  if (!auth) return (
    <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans', 'Segoe UI', sans-serif", color: C.text }}>
      <div style={{ ...card, width: 360, padding: 36, textAlign: "center", position: "relative" }}>
        <div style={{ position: "absolute", top: 16, right: 16 }}><LangSel lang={lang} setLang={setLang} /></div>
        <div style={{ width: 56, height: 56, borderRadius: 16, background: `linear-gradient(135deg, ${C.accent}, ${C.purple})`, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 26, fontWeight: 700, color: "#fff", marginBottom: 18 }}>P</div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{t.appName}</h1>
        <p style={{ color: C.textMuted, fontSize: 13, marginBottom: 28 }}>{mgrMode ? "Manager sign in" : t.pinPrompt}</p>
        {!mgrMode ? (<>
          <input type="text" value={loginUser} onChange={e => { setLoginUser(e.target.value); setLErr(""); }} placeholder="Username" style={{ ...inp, textAlign: "center", fontSize: 15, marginBottom: 10, fontFamily: "'DM Sans', sans-serif" }} autoFocus autoComplete="username" />
          <input type="password" maxLength={8} value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, "")); setLErr(""); }} onKeyDown={e => e.key === "Enter" && login()} placeholder={t.pinPlaceholder} style={{ ...inp, textAlign: "center", fontSize: 22, letterSpacing: 8, fontFamily: "'JetBrains Mono', monospace", marginBottom: 16 }} autoComplete="current-password" />
          {lErr && <div style={{ color: C.red, fontSize: 12, marginBottom: 12 }}>{lErr}</div>}
          <button onClick={login} style={{ width: "100%", padding: "12px", borderRadius: 10, border: "none", background: C.accent, color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer", marginBottom: 14 }}>{t.signIn}</button>
          <div onClick={() => { setMgrMode(true); setLErr(""); }} style={{ fontSize: 12, color: C.textMuted, cursor: "pointer", textDecoration: "underline" }}>Manager sign in</div>
        </>) : (<>
          <input type="email" value={mgrEmail} onChange={e => { setMgrEmail(e.target.value); setLErr(""); }} onKeyDown={e => e.key === "Enter" && mgrLogin()} placeholder="Email" style={{ ...inp, textAlign: "center", fontSize: 15, marginBottom: 10, fontFamily: "'DM Sans', sans-serif" }} autoFocus autoComplete="username" />
          <input type="password" value={mgrPw} onChange={e => { setMgrPw(e.target.value); setLErr(""); }} onKeyDown={e => e.key === "Enter" && mgrLogin()} placeholder="Password" style={{ ...inp, textAlign: "center", fontSize: 15, marginBottom: 16, fontFamily: "'DM Sans', sans-serif" }} autoComplete="current-password" />
          {lErr && <div style={{ color: C.red, fontSize: 12, marginBottom: 12 }}>{lErr}</div>}
          <button onClick={mgrLogin} disabled={mgrBusy} style={{ width: "100%", padding: "12px", borderRadius: 10, border: "none", background: C.accent, color: "#fff", fontWeight: 700, fontSize: 14, cursor: mgrBusy ? "default" : "pointer", opacity: mgrBusy ? 0.6 : 1, marginBottom: 14 }}>{mgrBusy ? "Signing in…" : t.signIn}</button>
          <div onClick={() => { setMgrMode(false); setLErr(""); }} style={{ fontSize: 12, color: C.textMuted, cursor: "pointer", textDecoration: "underline" }}>← Employee sign in</div>
        </>)}
      </div>
    </div>
  );

  // ═══════ NO ACCESS (signed in, but not a manager or the supervisor) ═══════
  if (auth.role === "none") return (
    <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans', 'Segoe UI', sans-serif", color: C.text }}>
      <div style={{ ...card, width: 360, padding: 36, textAlign: "center" }}>
        <div style={{ fontSize: 34, marginBottom: 12 }}>🔒</div>
        <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>No access</h1>
        <p style={{ color: C.textMuted, fontSize: 13, marginBottom: 24, lineHeight: 1.6 }}>This account isn't set up to use PeopleTrack. Please contact John if you think this is a mistake.</p>
        <button onClick={managerSignOut} style={{ width: "100%", padding: "12px", borderRadius: 10, border: "none", background: C.accent, color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>{t.signOut}</button>
      </div>
    </div>
  );

  // A person's own documents: SOP reviews, contracts and onboarding forms.
  // Shared by the worker screen (PIN login) and "My documents" for managers and
  // supervisors (email login); applyDocCheck / submitOnboardingDoc route each to
  // the right self-service database function.
  const renderSelfDocs = (selfRec, selfSubs) => {
    const aDocs = getAssignedDocs(docs, selfRec.id);
    return (<>
          <div style={card}>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{t.docProgress}</div><div style={{ color: C.textMuted, fontSize: 12, marginBottom: 16 }}>{t.yourDocStatus}</div>
            {aDocs.length === 0 && <div style={{ color: C.textDim }}>{t.noDocsAssigned}</div>}
            {["sop", "contract"].map(type => { const td = aDocs.filter(d => d.type === type); if (!td.length) return null; return (<div key={type} style={{ marginBottom: 16 }}><div style={{ fontSize: 11, color: C.textMuted, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 8 }}>{type === "sop" ? t.sops : t.contracts}</div>{td.map(doc => <EmpDocItem key={doc.id} doc={doc} emp={selfRec} isMgr={false} />)}</div>); })}
          </div>

          {/* Employee Onboarding Section */}
          {obDocs.some(d => obDocAppliesTo(d, selfRec.id)) && (
            <div style={{ ...card, marginTop: 18 }}>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Onboarding Documents</div>
              <div style={{ color: C.textMuted, fontSize: 12, marginBottom: 16 }}>Complete all onboarding documents below</div>

              {obOpenDocId ? (() => {
                const doc = obDocs.find(d => d.id === obOpenDocId);
                const existingRaw = selfSubs.find(s => s.employee_id === selfRec.id && s.document_id === obOpenDocId);
                const existing = obRedo === obOpenDocId ? null : existingRaw;
                if (!doc) return null;
                // If rejected — show message with redo button
                if (existing && existing.status === "rejected") {
                  return (
                    <div>
                      <button onClick={() => setObOpenDocId(null)} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 14, padding: 0 }}>← Back</button>
                      <div style={{ padding: "16px", borderRadius: 10, background: C.redSoft, textAlign: "center" }}>
                        <div style={{ fontSize: 28, marginBottom: 8 }}>❌</div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{doc.title}</div>
                        <div style={{ color: C.textMuted, fontSize: 12, marginTop: 4 }}>This document has been sent back by your manager. Please redo it below.</div>
                        {existing.manager_notes && <div style={{ marginTop: 10, padding: "8px 12px", borderRadius: 8, background: C.surfaceAlt, fontSize: 12, color: C.text, textAlign: "left" }}>Manager note: {existing.manager_notes}</div>}
                        <button onClick={() => setObRedo(obOpenDocId)} style={{ marginTop: 14, padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Start Again</button>
                      </div>
                    </div>
                  );
                }
                // If submitted/flagged/approved — show status
                if (existing && (existing.status === "submitted" || existing.status === "flagged" || existing.status === "approved")) {
                  return (
                    <div>
                      <button onClick={() => setObOpenDocId(null)} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 14, padding: 0 }}>← Back</button>
                      <div style={{ padding: "16px", borderRadius: 10, background: existing.status === "approved" ? C.greenSoft : C.amberSoft, textAlign: "center" }}>
                        <div style={{ fontSize: 28, marginBottom: 8 }}>{existing.status === "approved" ? "✅" : "📨"}</div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{doc.title}</div>
                        <div style={{ color: C.textMuted, fontSize: 12, marginTop: 4 }}>{existing.status === "approved" ? "Approved by manager" : existing.status === "flagged" ? "Submitted — flagged for manager review" : "Submitted — awaiting manager review"}</div>
                        {existing.manager_notes && <div style={{ marginTop: 10, padding: "8px 12px", borderRadius: 8, background: C.surfaceAlt, fontSize: 12, color: C.text }}>Manager note: {existing.manager_notes}</div>}
                      </div>
                    </div>
                  );
                }
                // Pending/draft/no submission — show the document form
                return <OnboardingDocView doc={doc} existing={existing} empName={selfRec.name} t={t} defaultLang={lang} onSubmit={(ans, sig) => submitOnboardingDoc(selfRec.id, doc.id, ans, sig)} onCancel={() => { setObOpenDocId(null); setObRedo(null); }} />;
              })() : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {obDocs.filter(d => obDocAppliesTo(d, selfRec.id)).map(doc => {
                    const sub = selfSubs.find(s => s.employee_id === selfRec.id && s.document_id === doc.id);
                    const st = sub?.status;
                    const icon = st === "approved" ? "✅" : st === "flagged" ? "⚠️" : st === "submitted" ? "📨" : st === "rejected" ? "❌" : "📋";
                    const bg = st === "approved" ? C.greenSoft : st === "flagged" || st === "submitted" ? C.amberSoft : st === "rejected" ? C.redSoft : C.surfaceAlt;
                    const borderCol = st === "approved" ? "rgba(34,197,94,0.18)" : st === "rejected" ? "rgba(239,68,68,0.18)" : C.border;
                    const canOpen = !st || st === "draft" || st === "rejected";
                    return (
                      <div key={doc.id} onClick={() => setObOpenDocId(doc.id)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", borderRadius: 10, background: bg, border: `1px solid ${borderCol}`, cursor: "pointer" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span style={{ fontSize: 18 }}>{icon}</span>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: st === "approved" ? C.green : C.text }}>{doc.title}</div>
                            <div style={{ fontSize: 10, color: C.textMuted }}>{doc.kind === "acknowledge" ? "Read & acknowledge" : doc.kind === "checklist" ? "Training checklist" : "Questionnaire"}{st ? ` · ${st}` : ""}</div>
                          </div>
                        </div>
                        {canOpen && <span style={{ color: C.accent, fontSize: 12, fontWeight: 600 }}>Open →</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        {sigDocId && (() => { const d = docs.find(x => x.id === sigDocId); if (!d) return null; return (<Modal onClose={() => setSigDocId(null)} wide><h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>{d.name}</h3><div style={{ fontSize: 12, color: C.textMuted, marginBottom: 14 }}>{t.reviewSign || "Sign Contract"}</div><ContractSignFlow doc={d} emp={selfRec} lang={lang} t={t} onSign={(sig, name, fv) => signContract(selfRec.id, d.id, sig, name, fv)} onCancel={() => setSigDocId(null)} onCache={(lg, payload) => saveDoc({ ...d, translations: { ...(d.translations || {}), [lg]: payload } })} /></Modal>); })()}
    </>);
  };

  // ═══════ EMPLOYEE VIEW ═══════
  if (!isManager && !isSupervisor) {
    const empSelfView = empRecord;
    if (!empSelfView) return <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", color: C.textMuted, fontFamily: "'DM Sans', sans-serif" }}><div style={{ textAlign: "center" }}><div style={{ fontSize: 16, marginBottom: 12 }}>Account not found</div><button onClick={empSignOut} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.signOut}</button></div></div>;
    const aDocs = getAssignedDocs(docs, empSelfView.id); const sp = docPct(empSelfView.docChecks, aDocs);
    const showPick = empSelfView.trackPickRate !== false;
    const last = empSelfView.pickHistory[empSelfView.pickHistory.length - 1]; const lPick = last ? last.rate : null; const lWk = last ? last.wk : null; const lTgt = lWk ? getTarget(lWk) : 14;
    const tr = empSelfView.pickHistory.length >= 2 ? empSelfView.pickHistory[empSelfView.pickHistory.length - 1].rate - empSelfView.pickHistory[empSelfView.pickHistory.length - 2].rate : 0;
    return (
      <div style={{ minHeight: "100vh", background: C.bg, color: C.text, fontFamily: "'DM Sans', 'Segoe UI', sans-serif" }}>
        <div style={{ borderBottom: `1px solid ${C.border}`, padding: "14px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", background: C.surface, flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}><div style={{ width: 34, height: 34, borderRadius: 9, background: `linear-gradient(135deg, ${C.accent}, ${C.purple})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, fontWeight: 700, color: "#fff" }}>P</div><div><div style={{ fontWeight: 700, fontSize: 15 }}>{t.welcome}, {empSelfView.name.split(" ")[0]}</div><div style={{ fontSize: 11, color: C.textMuted }}>{roleLabel(empSelfView.role)}</div></div></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}><LangSel lang={lang} setLang={setLang} /><button onClick={empSignOut} style={{ ...nb(false), color: C.red, fontSize: 12 }}>{t.signOut}</button></div>
        </div>
        <div style={{ maxWidth: 720, margin: "0 auto", padding: "28px 20px" }}>
          {showPick && <div style={{ ...card, marginBottom: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
              <div><div style={lbl}>{t.latestPickRate} {lWk ? `(${t.wk} ${lWk})` : ""}</div><div style={{ display: "flex", alignItems: "baseline", gap: 10 }}><span style={{ fontSize: 42, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: lPick !== null ? (lPick >= lTgt ? C.green : C.red) : C.textDim }}>{lPick !== null ? lPick.toFixed ? lPick.toFixed(1) : lPick : "—"}</span><span style={{ fontSize: 14, color: C.textMuted }}>/ {typeof lTgt === "number" ? lTgt.toFixed(1) : lTgt} kg/hr</span>{tr !== 0 && <span style={{ fontSize: 13, fontWeight: 600, color: tr > 0 ? C.green : C.red }}>{tr > 0 ? "▲" : "▼"} {Math.abs(tr).toFixed(1)}</span>}</div>{lPick !== null && <Badge color={lPick >= lTgt ? C.green : C.red} bg={lPick >= lTgt ? C.greenSoft : C.redSoft}>{lPick >= lTgt ? t.aboveTarget : t.belowTarget}</Badge>}</div>
              <div style={{ textAlign: "right" }}><div style={lbl}>{t.docProgress}</div><div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}><Ring percent={sp} size={40} stroke={4} color={sp === 100 ? C.green : sp >= 50 ? C.amber : C.red} /><span style={{ fontSize: 18, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>{sp}%</span></div></div>
            </div>
            <div style={lbl}>{t.pickRateTrend}</div><div style={{ overflowX: "auto" }}><PickChart history={empSelfView.pickHistory} width={660} height={170} t={t} /></div>
          </div>}
          {empSelfView.notes && <div style={{ ...card, marginBottom: 18 }}><div style={lbl}>{t.notesFromManager}</div><div style={{ fontSize: 13, lineHeight: 1.6, marginTop: 6 }}>{empSelfView.notes}</div></div>}
          <MyPayCard rows={myPay} shifts={myShifts} t={t} lang={lang} />
          {renderSelfDocs(empSelfView, empSubs)}
        </div>
        {viewSig && <Modal onClose={() => setViewSig(null)}><h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>{t.signature}</h3><img src={viewSig} alt="Sig" style={{ width: "100%", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt }} /><div style={{ textAlign: "right", marginTop: 12 }}><button onClick={() => setViewSig(null)} style={{ padding: "8px 18px", borderRadius: 7, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.close}</button></div></Modal>}
      </div>
    );
  }

  // ═══════ MANAGER VIEW ═══════
  const activeEmps = emps.filter(e => !e.archived);
  const displayEmps = showArchived ? emps : activeEmps;
  const pickEmps = activeEmps.filter(e => e.trackPickRate !== false);
  const pickEmpsWithData = pickEmps.filter(e => e.pickHistory.length > 0 && e.pickHistory[e.pickHistory.length - 1].rate > 0);
  const avgPick = pickEmpsWithData.length ? Math.round(pickEmpsWithData.reduce((s, e) => s + e.pickHistory[e.pickHistory.length - 1].rate, 0) * 10 / pickEmpsWithData.length) / 10 : 0;
  const avgDoc = activeEmps.length ? Math.round(activeEmps.reduce((s, e) => s + docPct(e.docChecks, getAssignedDocs(docs, e.id)), 0) / activeEmps.length) : 0;
  const fullC = activeEmps.filter(e => docPct(e.docChecks, getAssignedDocs(docs, e.id)) === 100).length;
  const needA = activeEmps.filter(e => { const last = e.pickHistory[e.pickHistory.length - 1]; if (!last) return true; return last.rate < getTarget(last.wk) || docPct(e.docChecks, getAssignedDocs(docs, e.id)) < 40; }).length;

  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.text, fontFamily: "'DM Sans', 'Segoe UI', sans-serif", fontSize: 14, lineHeight: 1.55 }}>
      <div style={{ borderBottom: `1px solid ${C.border}`, padding: "14px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", background: C.surface, flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><div style={{ width: 34, height: 34, borderRadius: 9, background: `linear-gradient(135deg, ${C.accent}, ${C.purple})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, fontWeight: 700, color: "#fff" }}>P</div><div><div style={{ fontWeight: 700, fontSize: 15 }}>{t.appName}</div><div style={{ fontSize: 11, color: C.textMuted }}>{isManager ? t.managerView : "Supervisor View"}{authUser ? ` · ${authUser.name}` : ""}</div></div></div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <button style={nb(view === "dashboard")} onClick={() => setView("dashboard")}>{t.dashboard}</button>
          <button style={nb(view === "employees" || view === "detail")} onClick={() => setView("employees")}>{t.employees}</button>
          {isManager && <button style={nb(view === "documents")} onClick={() => setView("documents")}>{t.documents}</button>}
          <button style={nb(view === "onboarding")} onClick={() => setView("onboarding")}>Onboarding</button>
          <button style={nb(view === "mydocs")} onClick={() => setView("mydocs")}>My documents</button>
          {isSupervisor && <button style={nb(view === "mypay")} onClick={() => setView("mypay")}>{payT(lang)("tab")}</button>}
          {isManager && <button style={nb(view === "audits" || view === "auditDetail")} onClick={() => setView("audits")}>Audits</button>}
          {isManager && <button style={nb(view === "assistant")} onClick={() => setView("assistant")}>✨ Assistant</button>}
          {isManager && <button onClick={() => exportXLS(activeEmps, docs, t)} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "rgba(34,197,94,0.15)", color: C.green, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>📊 {t.exportExcel}</button>}
          {isManager && <button onClick={() => runCompliancePDF(activeEmps)} disabled={pdfBusy} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "rgba(239,68,68,0.13)", color: "#f87171", fontWeight: 600, fontSize: 13, cursor: pdfBusy ? "wait" : "pointer", opacity: pdfBusy ? 0.6 : 1 }}>{pdfBusy ? "Building PDF…" : "📄 Compliance PDF"}</button>}
          <div style={{ width: 1, height: 24, background: C.border, margin: "0 4px" }} /><LangSel lang={lang} setLang={setLang} />
          <button onClick={managerSignOut} style={{ ...nb(false), color: C.red, fontSize: 12 }}>{t.signOut}</button>
        </div>
      </div>
      <div style={{ maxWidth: 980, margin: "0 auto", padding: "28px 20px" }}>

        {view === "dashboard" && (<div>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{t.dashboard}</h2><p style={{ color: C.textMuted, marginBottom: 24, fontSize: 13 }}>{t.dashDesc}</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 14, marginBottom: 28 }}>
            {[{ l: t.employees, v: activeEmps.length, c: C.accent },{ l: t.avgPickRate, v: avgPick, c: C.amber },{ l: t.avgDocCompliance, v: `${avgDoc}%`, c: C.green },{ l: t.fullyCompliant, v: fullC, c: C.green },{ l: t.needsAttention, v: needA, c: C.red }].map((s, i) => (<div key={i} style={{ ...card, padding: 16, borderLeft: `3px solid ${s.c}` }}><div style={{ ...lbl, marginBottom: 6 }}>{s.l}</div><div style={{ fontSize: 26, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: s.c }}>{s.v}</div></div>))}
          </div>
          <div style={{ ...card, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "14px 18px", borderBottom: `1px solid ${C.border}`, fontWeight: 600, fontSize: 13 }}>{t.teamOverview}</div>
            <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr style={{ borderBottom: `1px solid ${C.border}` }}>{[t.employee, t.role, "kg/hr", t.trend, t.docProgress, t.status].map(h => (<th key={h} style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600, whiteSpace: "nowrap" }}>{h}</th>))}</tr></thead>
              <tbody>{displayEmps.map(emp => { const ad = getAssignedDocs(docs, emp.id); const dp = docPct(emp.docChecks, ad); const last = emp.pickHistory[emp.pickHistory.length - 1]; const lp = last ? last.rate : 0; const tgt = getTarget(last ? last.wk : 0); const met = lp >= tgt; const tr = emp.pickHistory.length >= 2 ? emp.pickHistory[emp.pickHistory.length - 1].rate - emp.pickHistory[emp.pickHistory.length - 2].rate : 0;
                return (<tr key={emp.id} onClick={() => { setSelId(emp.id); setView("detail"); }} style={{ borderBottom: `1px solid ${C.border}`, cursor: "pointer" }} onMouseEnter={e => e.currentTarget.style.background = C.surfaceAlt} onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  <td style={{ padding: "11px 14px", fontWeight: 600 }}>{emp.name}</td><td style={{ padding: "11px 14px", color: C.textMuted }}>{roleLabel(emp.role)}</td>
                  <td style={{ padding: "11px 14px" }}><span style={{ color: met ? C.green : C.red, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>{typeof lp === "number" ? lp.toFixed(1) : lp}</span><span style={{ color: C.textDim, fontSize: 12 }}>/{typeof tgt === "number" ? tgt.toFixed(1) : tgt}</span></td>
                  <td style={{ padding: "11px 14px" }}>{tr !== 0 ? <span style={{ fontSize: 12, fontWeight: 600, color: tr > 0 ? C.green : C.red }}>{tr > 0 ? "▲" : "▼"}{Math.abs(tr).toFixed(1)}</span> : <span style={{ color: C.textDim }}>—</span>}</td>
                  <td style={{ padding: "11px 14px" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><div style={{ flex: 1, maxWidth: 100, height: 5, background: C.border, borderRadius: 99, overflow: "hidden" }}><div style={{ width: `${dp}%`, height: "100%", background: dp === 100 ? C.green : dp >= 50 ? C.amber : C.red, borderRadius: 99 }} /></div><span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: C.textMuted }}>{dp}%</span></div></td>
                  <td style={{ padding: "11px 14px" }}>{dp === 100 && met ? <Badge color={C.green} bg={C.greenSoft}>{t.excellent}</Badge> : !met || dp < 40 ? <Badge color={C.red} bg={C.redSoft}>{t.attention}</Badge> : <Badge color={C.amber} bg={C.amberSoft}>{t.inProgress}</Badge>}</td>
                </tr>); })}</tbody>
            </table></div>
          </div>
        </div>)}

        {view === "employees" && (<div>
          {(() => { const roles = [...new Set(displayEmps.map(e => e.role))].sort(); return (<>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
            <div><h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{t.employees}</h2><p style={{ color: C.textMuted, fontSize: 13 }}>{activeEmps.length} {t.teamMembers}{emps.length !== activeEmps.length ? ` · ${emps.length - activeEmps.length} archived` : ""}</p></div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} style={{ padding: "8px 12px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 12, outline: "none", cursor: "pointer", fontFamily: "inherit" }}><option value="all">All Roles</option>{roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</select>
              <select value={empTypeFilter} onChange={e => setEmpTypeFilter(e.target.value)} style={{ padding: "8px 12px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 12, outline: "none", cursor: "pointer", fontFamily: "inherit" }}><option value="all">All Types</option><option value="permanent">Permanent</option><option value="seasonal">Seasonal</option><option value="casual">Casual</option></select>
              <input placeholder={t.search} value={search} onChange={e => setSearch(e.target.value)} style={{ ...inp, width: 170 }} />
              {isManager && <button onClick={() => setShowArchived(!showArchived)} style={{ padding: "7px 12px", borderRadius: 7, border: `1px solid ${C.border}`, background: showArchived ? C.amberSoft : "transparent", color: showArchived ? C.amber : C.textDim, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{showArchived ? "Hide Archived" : "Show Archived"}</button>}
              {isManager && <button onClick={() => setShowAE(true)} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.add}</button>}
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(275px, 1fr))", gap: 14 }}>
            {displayEmps.filter(e => (roleFilter === "all" || e.role === roleFilter) && (empTypeFilter === "all" || e.employmentType === empTypeFilter) && (e.name.toLowerCase().includes(search.toLowerCase()) || roleLabel(e.role).toLowerCase().includes(search.toLowerCase()))).map(emp => { const ad = getAssignedDocs(docs, emp.id); const dp = docPct(emp.docChecks, ad); const last = emp.pickHistory[emp.pickHistory.length - 1]; const lp = last ? last.rate : 0; const tgt = getTarget(last ? last.wk : 0); const met = lp >= tgt;
              return (<div key={emp.id} onClick={() => { setSelId(emp.id); setView("detail"); }} style={{ ...card, cursor: "pointer", transition: "border-color 0.2s", opacity: emp.archived ? 0.5 : 1 }} onMouseEnter={e => e.currentTarget.style.borderColor = C.accent} onMouseLeave={e => e.currentTarget.style.borderColor = C.border}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}><div><div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{emp.name}{emp.archived ? " (Archived)" : ""}</div><div style={{ color: C.textMuted, fontSize: 12 }}>{roleLabel(emp.role)}{emp.employmentType !== "permanent" ? <span style={{ marginLeft: 6, padding: "1px 6px", borderRadius: 4, fontSize: 10, fontWeight: 600, background: emp.employmentType === "seasonal" ? C.amberSoft : C.accentSoft, color: emp.employmentType === "seasonal" ? C.amber : C.accent }}>{emp.employmentType}</span> : ""}</div></div><Ring percent={dp} size={42} stroke={4} color={dp === 100 ? C.green : dp >= 50 ? C.amber : C.red} /></div>
                <div style={{ marginTop: 14, display: "flex", justifyContent: "space-between" }}><div><span style={{ fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: met ? C.green : C.red }}>{typeof lp === "number" ? lp.toFixed(1) : lp}</span><span style={{ fontSize: 11, color: C.textDim }}>/{typeof tgt === "number" ? tgt.toFixed(1) : tgt}</span></div><span style={{ fontSize: 11, color: C.textMuted, fontFamily: "'JetBrains Mono', monospace" }}>{dp}%</span></div>
              </div>); })}
          </div>
          {showAE && <Modal onClose={() => setShowAE(false)}><h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>{t.addEmployee}</h3>
            {[{ l: t.fullName, v: nN, s: sNN, p: "e.g. Jane Smith" },{ l: "Username", v: nUN, s: sNUN, p: "e.g. jsmith" }].map(f => (<div key={f.l} style={{ marginBottom: 12 }}><label style={lbl}>{f.l}</label><input value={f.v} onChange={e => f.s(e.target.value)} placeholder={f.p} style={inp} /></div>))}
            <div style={{ marginBottom: 12 }}><label style={lbl}>{t.role}</label><select value={nR} onChange={e => sNR(e.target.value)} style={inp}>{ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></div>
            {[{ l: t.pinForSignIn, v: nP, s: v => sNP(v.replace(/\D/g, "")), p: "e.g. 7777" },{ l: "Phone (for WhatsApp)", v: nPH, s: sNPH, p: "e.g. +447700900123" }].map(f => (<div key={f.l} style={{ marginBottom: 12 }}><label style={lbl}>{f.l}</label><input value={f.v} onChange={e => f.s(e.target.value)} placeholder={f.p} style={inp} /></div>))}
            <div style={{ marginBottom: 12 }}><label style={lbl}>Account Type</label><div style={{ display: "flex", gap: 8 }}>{["employee", "supervisor", "manager"].map(r => (<button key={r} onClick={() => sNRole(r)} style={{ flex: 1, padding: "9px", borderRadius: 8, border: `1px solid ${nRole === r ? C.accent : C.border}`, background: nRole === r ? C.accentSoft : "transparent", color: nRole === r ? C.accent : C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer", textTransform: "capitalize" }}>{r}</button>))}</div></div>
            <div style={{ marginBottom: 12 }}><label style={lbl}>Employment Type</label><div style={{ display: "flex", gap: 8 }}>{["permanent", "seasonal", "casual"].map(et => (<button key={et} onClick={() => sNET(et)} style={{ flex: 1, padding: "9px", borderRadius: 8, border: `1px solid ${nET === et ? C.accent : C.border}`, background: nET === et ? C.accentSoft : "transparent", color: nET === et ? C.accent : C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer", textTransform: "capitalize" }}>{et}</button>))}</div></div>
            <div style={{ marginBottom: 12 }}><label style={lbl}>{t.startDate}</label><input type="date" value={nSD} onChange={e => sNSD(e.target.value)} style={inp} /></div>
            {nET === "seasonal" && <div style={{ marginBottom: 12 }}><label style={lbl}>Contract End Date</label><input type="date" value={nED} onChange={e => sNED(e.target.value)} style={inp} /></div>}
            <div style={{ marginBottom: 16 }}><label onClick={() => sNTP(!nTP)} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: "10px 12px", borderRadius: 8, background: nTP ? C.accentSoft : C.surfaceAlt, border: `1px solid ${nTP ? C.accent : C.border}` }}><div style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${nTP ? C.accent : C.textDim}`, background: nTP ? C.accent : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{nTP && <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6L5 8.5L9.5 3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div><span style={{ fontWeight: 600, fontSize: 13, color: nTP ? C.accent : C.textMuted }}>{t.trackPickRate || "Track Pick Rate"}</span></label></div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button onClick={() => setShowAE(false)} style={{ padding: "9px 18px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.cancel}</button><button onClick={addE} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: nN.trim() && nP.trim() ? 1 : 0.4 }}>{t.add}</button></div>
          </Modal>}
        </>); })()}
        </div>)}

        {view === "documents" && (<div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
            <div><h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{t.documents}</h2><p style={{ color: C.textMuted, fontSize: 13 }}>{t.docManageDesc}</p></div>
            <div style={{ display: "flex", gap: 8 }}><button onClick={() => exportDocProgress(activeEmps, docs)} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "rgba(34,197,94,0.15)", color: C.green, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>📊 Export Progress</button><button onClick={() => setShowAD(true)} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.addDocument}</button></div>
          </div>
          {["sop", "contract"].map(type => { const td = docs.filter(d => d.type === type); if (!td.length) return null; return (<div key={type} style={{ marginBottom: 24 }}><div style={{ ...lbl, marginBottom: 10, fontSize: 12 }}>{type === "sop" ? t.sops : t.contracts}</div><div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{td.map(doc => { const aEmps = activeEmps.filter(e => doc.assignedTo?.includes("all") || doc.assignedTo?.includes(e.id)); const sc = aEmps.filter(e => e.docChecks[doc.id]).length; return (<div key={doc.id} style={{ ...card, padding: "14px 18px" }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}><div style={{ flex: 1, minWidth: 200 }}><div style={{ fontWeight: 600, fontSize: 14 }}>{doc.type === "contract" ? "📝" : "📄"} {doc.name}</div><div style={{ fontSize: 11, color: C.textMuted, marginTop: 3 }}>{sc}/{aEmps.length} {doc.type === "contract" ? t.signed : t.reviewed}{doc.contractText ? " · 📋" : ""}{doc.url && <> · <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ color: C.accent, textDecoration: "none" }}>{t.viewDoc}↗</a></>}</div></div><div style={{ display: "flex", gap: 6 }}><button onClick={() => setShowAssign(doc.id)} style={{ padding: "5px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "transparent", color: C.accent, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{t.assignDocs}</button><button onClick={() => { if (window.confirm(`${t.remove} "${doc.name}"?`)) remD(doc.id); }} style={{ background: C.redSoft, border: "none", color: C.red, padding: "5px 12px", borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{t.remove}</button></div></div><div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 6 }}>{aEmps.map(emp => { const chk = emp.docChecks[doc.id]; const st = chk?.status; const isSigned = st === "signed"; const isOpened = st === "opened"; const chipBg = isSigned ? C.greenSoft : (isOpened ? C.amberSoft : (chk ? C.greenSoft : C.redSoft)); const chipColor = isSigned ? C.green : (isOpened ? C.amber : (chk ? C.green : C.red)); const chipIcon = isSigned ? "✓" : (isOpened ? "◎" : (chk ? "✓" : "✗")); return (<div key={emp.id} style={{ padding: "4px 10px", borderRadius: 6, fontSize: 11, fontWeight: 600, background: chipBg, color: chipColor }}>{emp.name.split(" ")[0]} {chipIcon}</div>); })}</div></div>); })}</div></div>); })}
          {showAssign && (() => { const doc = docs.find(d => d.id === showAssign); if (!doc) return null; const isAll = doc.assignedTo?.includes("all"); return (<Modal onClose={() => setShowAssign(null)}><h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>{t.assignDocs}</h3><div style={{ color: C.textMuted, fontSize: 13, marginBottom: 18 }}>{doc.name}</div><div style={{ marginBottom: 12 }}><label onClick={() => toggleAssign(doc.id, "all")} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, background: isAll ? C.accentSoft : C.surfaceAlt, border: `1px solid ${isAll ? C.accent : C.border}`, cursor: "pointer", marginBottom: 8 }}><div style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${isAll ? C.accent : C.textDim}`, background: isAll ? C.accent : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{isAll && <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6L5 8.5L9.5 3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div><span style={{ fontWeight: 600, fontSize: 13, color: isAll ? C.accent : C.text }}>{t.allEmployees}</span></label>{!isAll && activeEmps.map(emp => { const assigned = doc.assignedTo?.includes(emp.id); return (<label key={emp.id} onClick={() => toggleAssign(doc.id, emp.id)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderRadius: 8, background: assigned ? C.greenSoft : C.surfaceAlt, border: `1px solid ${assigned ? "rgba(34,197,94,0.18)" : C.border}`, cursor: "pointer", marginBottom: 5 }}><div style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${assigned ? C.green : C.textDim}`, background: assigned ? C.green : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{assigned && <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6L5 8.5L9.5 3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div><div><div style={{ fontWeight: 600, fontSize: 13 }}>{emp.name}</div><div style={{ fontSize: 11, color: C.textMuted }}>{roleLabel(emp.role)}</div></div></label>); })}</div><div style={{ textAlign: "right" }}><button onClick={() => setShowAssign(null)} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.close}</button></div></Modal>); })()}
          {showAD && <Modal onClose={() => setShowAD(false)} wide={nDT === "contract"}><h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>{t.addDocument}</h3>
            <div style={{ marginBottom: 12 }}><label style={lbl}>{t.docName}</label><input value={nDN} onChange={e => sNDN(e.target.value)} placeholder="e.g. Employment Contract" style={inp} /></div>
            <div style={{ marginBottom: 12 }}><label style={lbl}>{t.type}</label><div style={{ display: "flex", gap: 8 }}>{["sop", "contract"].map(ty => (<button key={ty} onClick={() => sNDT(ty)} style={{ flex: 1, padding: "9px", borderRadius: 8, border: `1px solid ${nDT === ty ? C.accent : C.border}`, background: nDT === ty ? C.accentSoft : "transparent", color: nDT === ty ? C.accent : C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{ty === "sop" ? t.sop : t.contract}</button>))}</div></div>
            <div style={{ marginBottom: 12 }}><label style={lbl}>{t.linkToDoc}</label><input value={nDU} onChange={e => sNDU(e.target.value)} placeholder="https://drive.google.com/..." style={inp} /><div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>{t.linkHint}</div></div>
            {nDT === "sop" && <div style={{ marginBottom: 12 }}><label style={lbl}>Review Period (months)</label><input type="number" min="1" max="60" value={nRM} onChange={e => sNRM(e.target.value)} placeholder="12" style={inp} /><div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>Employees will be prompted to re-review after this period</div></div>}
            {nDT === "contract" && <div style={{ marginBottom: 12 }}><label style={lbl}>{t.contractText}</label><textarea value={nDC} onChange={e => sNDC(e.target.value)} placeholder="Paste the full contract wording here..." rows={10} style={{ ...inp, resize: "vertical", lineHeight: 1.6 }} /><div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>{t.contractTextHint}</div></div>}
            {nDT === "contract" && <div style={{ marginBottom: 12 }}>
              <label style={lbl}>Fill-in fields (optional)</label>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 8 }}>Dropdowns, dates or text the worker completes before signing. Put {"{{"}token{"}}"} in the wording above to drop an answer inline.</div>
              {nFields.map((f, idx) => (<div key={idx} style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: 10, marginBottom: 8 }}>
                <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
                  <input value={f.label} onChange={e => { const v = [...nFields]; v[idx] = { ...f, label: e.target.value, id: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) }; sNFields(v); }} placeholder="Field label (e.g. Where you will live)" style={{ ...inp, flex: 1, minWidth: 140, padding: "7px 10px", fontSize: 12 }} />
                  <select value={f.type} onChange={e => { const v = [...nFields]; v[idx] = { ...f, type: e.target.value }; sNFields(v); }} style={{ ...inp, width: 112, padding: "7px 10px", fontSize: 12, cursor: "pointer" }}><option value="text">Text</option><option value="select">Dropdown</option><option value="date">Date</option></select>
                  <button onClick={() => sNFields(nFields.filter((_, i) => i !== idx))} style={{ background: C.redSoft, border: "none", color: C.red, borderRadius: 6, padding: "0 10px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>✕</button>
                </div>
                {f.type === "select" && <textarea value={(f.options || []).join("\n")} onChange={e => { const v = [...nFields]; v[idx] = { ...f, options: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) }; sNFields(v); }} placeholder="One option per line (e.g. Home Yard)" rows={3} style={{ ...inp, fontSize: 12, resize: "vertical", marginBottom: 6 }} />}
                <label onClick={() => { const v = [...nFields]; v[idx] = { ...f, required: !f.required }; sNFields(v); }} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 11, color: f.required ? C.accent : C.textMuted }}><span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${f.required ? C.accent : C.textDim}`, background: f.required ? C.accent : "transparent", display: "inline-block" }} />Required</label>
                {f.id && <span style={{ fontSize: 10, color: C.textDim, marginLeft: 10, fontFamily: "'JetBrains Mono', monospace" }}>token: {"{{"}{f.id}{"}}"}</span>}
              </div>))}
              <button onClick={() => sNFields([...nFields, { id: "", label: "", type: "text", options: [], required: true }])} style={{ background: "transparent", border: `1px dashed ${C.border}`, color: C.accent, padding: "6px 12px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>+ Add field</button>
            </div>}
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button onClick={() => setShowAD(false)} style={{ padding: "9px 18px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.cancel}</button><button onClick={addD} disabled={savingDoc} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: savingDoc ? "default" : "pointer", opacity: nDN.trim() && !savingDoc ? 1 : 0.4 }}>{savingDoc ? "Translating…" : t.add}</button></div>
            {savingDoc && <div style={{ fontSize: 11, color: C.textMuted, textAlign: "right", marginTop: 6 }}>Pre-translating into all languages so workers open it instantly — this can take a few seconds.</div>}
          </Modal>}
        </div>)}

        {/* ═══ ONBOARDING (Manager) ═══ */}
        {view === "onboarding" && (<div>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>Onboarding</h2>
          <p style={{ color: C.textMuted, marginBottom: 24, fontSize: 13 }}>Track new employee onboarding progress and review submissions</p>

          {/* Review queue - flagged/submitted items (managers only) */}
          {isManager && (() => {
            const pendingSubs = obSubs.filter(s => s.status === "flagged" || s.status === "submitted");
            if (pendingSubs.length > 0 && !obReviewId) return (
              <div style={{ ...card, marginBottom: 20, borderLeft: `3px solid ${C.amber}` }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>📋 Pending Reviews ({pendingSubs.length})</div>
                {pendingSubs.map(sub => {
                  const doc = obDocs.find(d => d.id === sub.document_id);
                  const emp = emps.find(e => e.id === sub.employee_id);
                  return (
                    <div key={sub.id} onClick={() => setObReviewId(sub.id)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderRadius: 8, background: sub.status === "flagged" ? C.redSoft : C.surfaceAlt, border: `1px solid ${sub.status === "flagged" ? "rgba(239,68,68,0.2)" : C.border}`, marginBottom: 6, cursor: "pointer" }}>
                      <div><div style={{ fontWeight: 600, fontSize: 13 }}>{emp?.name || "Unknown"}</div><div style={{ fontSize: 11, color: C.textMuted }}>{doc?.title || "Unknown document"}</div></div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {sub.status === "flagged" && <span style={{ padding: "2px 8px", borderRadius: 99, fontSize: 10, fontWeight: 700, background: C.redSoft, color: C.red }}>⚠ {sub.flag_reasons?.length || 0} flags</span>}
                        <span style={{ color: C.textDim }}>›</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
            return null;
          })()}

          {/* Review detail (managers only) */}
          {isManager && obReviewId && (() => {
            const sub = obSubs.find(s => s.id === obReviewId);
            if (!sub) return null;
            const doc = obDocs.find(d => d.id === sub.document_id);
            const emp = emps.find(e => e.id === sub.employee_id);
            if (!doc) return null;
            return (
              <div style={card}>
                <ManagerReviewDetail sub={sub} doc={doc} empName={emp?.name || "Unknown"} t={t} selfReview={!!myStaffId && sub.employee_id === myStaffId} onBack={() => setObReviewId(null)} onApprove={(notes, sig) => approveOnboardingSub(sub.id, notes, sig)} onReject={(notes) => rejectOnboardingSub(sub.id, notes)} />
              </div>
            );
          })()}

          {/* Supervisor sign-off queue: practical training checklists (supervisors and managers) */}
          {!obReviewId && isSupervisor && (() => {
            const pending = obSubs.filter(s => (s.status === "submitted" || s.status === "flagged") && obDocs.find(d => d.id === s.document_id)?.kind === "checklist");
            return (
              <div style={{ ...card, marginBottom: 20, borderLeft: `3px solid ${C.amber}` }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>✍️ Practical sign-offs to approve ({pending.length})</div>
                <div style={{ color: C.textMuted, fontSize: 12, marginBottom: 12 }}>Only approve once you have shown the worker each item on site and watched them do it safely.</div>
                {pending.length === 0 && <div style={{ color: C.textDim, fontSize: 13 }}>Nothing waiting for sign-off.</div>}
                {pending.map(sub => {
                  const doc = obDocs.find(d => d.id === sub.document_id);
                  const emp = emps.find(e => e.id === sub.employee_id);
                  return (
                    <div key={sub.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "10px 14px", borderRadius: 8, background: C.surfaceAlt, marginBottom: 6, flexWrap: "wrap" }}>
                      <div><div style={{ fontWeight: 600, fontSize: 13 }}>{emp?.name || "Unknown"}</div><div style={{ fontSize: 11, color: C.textMuted }}>{doc?.title}</div>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, color: C.textMuted }}>{(doc?.body?.items || []).map(it => <li key={it.id}>{it.text}</li>)}</ul></div>
                      <button disabled={signoffBusy === sub.id} onClick={async () => {
                        if (!window.confirm(`Confirm you have shown ${emp?.name || "this worker"} every item listed and watched them do it safely.`)) return;
                        setSignoffBusy(sub.id);
                        try { const { error } = await supabase.rpc("app_signoff_onboarding", { p_employee_id: sub.employee_id, p_document_id: sub.document_id, p_notes: "" }); if (error) throw error; await refreshObSubs(); }
                        catch (e) { console.error("Sign-off failed", e); alert("Sign-off failed. Please try again."); }
                        finally { setSignoffBusy(null); }
                      }} style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: C.green, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{signoffBusy === sub.id ? "Saving..." : "Approve sign-off"}</button>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* Assign limited training topics to the workers they apply to (managers only) */}
          {!obReviewId && isManager && (() => {
            const groups = [...new Set(obDocs.map(d => d.body?.audience).filter(a => a && a !== "all"))];
            if (!groups.length) return null;
            return (
              <div style={{ ...card, marginBottom: 20 }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Training for some workers only</div>
                <div style={{ color: C.textMuted, fontSize: 12, marginBottom: 12 }}>Choose which workers get each of these topics. Everyone else will not see them.</div>
                {groups.map(g => {
                  const gDocs = obDocs.filter(d => d.body?.audience === g);
                  const assigned = new Set(gDocs[0]?.body?.assigned_to || []);
                  return (
                    <div key={g} style={{ marginBottom: 12 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{OB_AUDIENCE_LABELS[g] || g} <span style={{ color: C.textMuted, fontWeight: 400 }}>({assigned.size} assigned)</span></div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {activeEmps.map(emp => {
                          const on = assigned.has(emp.id);
                          return <button key={emp.id} onClick={async () => {
                            const next = on ? [...assigned].filter(x => x !== emp.id) : [...assigned, emp.id];
                            for (const d of gDocs) { await supabase.from("onboarding_documents").update({ body: { ...d.body, assigned_to: next } }).eq("id", d.id); }
                            await refreshObDocs();
                          }} style={{ padding: "5px 10px", borderRadius: 99, fontSize: 12, cursor: "pointer", border: `1px solid ${on ? C.green : C.border}`, background: on ? C.greenSoft : "transparent", color: on ? C.green : C.textMuted }}>{on ? "✓ " : ""}{emp.name}</button>;
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* Employee onboarding progress */}
          {!obReviewId && (
            <div style={{ ...card, padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "14px 18px", borderBottom: `1px solid ${C.border}`, fontWeight: 600, fontSize: 13 }}>Employee Onboarding Progress</div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr style={{ borderBottom: `1px solid ${C.border}` }}>
                    <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600 }}>Employee</th>
                    {obDocs.map(d => <th key={d.id} style={{ textAlign: "center", padding: "10px 8px", fontSize: 10, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.5, fontWeight: 600, maxWidth: 100 }}>{d.title.length > 20 ? d.title.slice(0, 18) + "…" : d.title}</th>)}
                    <th style={{ textAlign: "center", padding: "10px 14px", fontSize: 11, color: C.textMuted, textTransform: "uppercase", fontWeight: 600 }}>Progress</th>
                  </tr></thead>
                  <tbody>{activeEmps.map(emp => {
                    const prog = getEmpObProgress(emp.id);
                    return (
                      <tr key={emp.id} style={{ borderBottom: `1px solid ${C.border}` }}>
                        <td style={{ padding: "10px 14px", fontWeight: 600, fontSize: 13 }}>{emp.name}<div style={{ fontSize: 11, color: C.textMuted }}>{roleLabel(emp.role)}</div></td>
                        {obDocs.map(d => {
                          if (!obDocAppliesTo(d, emp.id)) return <td key={d.id} style={{ textAlign: "center", padding: "6px", fontSize: 12, color: C.textDim, verticalAlign: "middle" }} title="Not assigned to this employee">—</td>;
                          const sub = obSubs.find(s => s.employee_id === emp.id && s.document_id === d.id);
                          const st = sub?.status;
                          const icon = st === "approved" ? "✅" : st === "flagged" ? "⚠️" : st === "submitted" ? "📨" : st === "rejected" ? "❌" : "⬜";
                          const bgCol = st === "approved" ? C.greenSoft : st === "flagged" ? C.redSoft : st === "submitted" ? C.amberSoft : "transparent";
                          return <td key={d.id} style={{ textAlign: "center", padding: "6px", fontSize: 16, background: bgCol, verticalAlign: "middle" }}>
                            <div>{icon}</div>
                            {isManager && sub && (st === "approved" || st === "submitted" || st === "flagged") && <button onClick={(e) => { e.stopPropagation(); downloadOnboardingCert(d, sub, emp.name); }} style={{ marginTop: 2, padding: "2px 6px", borderRadius: 4, border: `1px solid ${C.border}`, background: "transparent", color: C.accent, fontWeight: 600, fontSize: 9, cursor: "pointer" }}>📥</button>}
                          </td>;
                        })}
                        <td style={{ textAlign: "center", padding: "10px 14px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "center" }}>
                            <div style={{ width: 60, height: 5, background: C.border, borderRadius: 99, overflow: "hidden" }}><div style={{ width: `${prog.pct}%`, height: "100%", background: prog.pct === 100 ? C.green : C.amber, borderRadius: 99 }} /></div>
                            <span style={{ fontSize: 11, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: prog.pct === 100 ? C.green : C.textMuted }}>{prog.done}/{prog.total}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            </div>
          )}
        </div>)}

        {/* ═══ AUDITS (Manager) ═══ */}
        {view === "audits" && (<div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, flexWrap: "wrap", gap: 12 }}>
            <div><h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>Audits</h2><p style={{ color: C.textMuted, fontSize: 13 }}>One framework covering Red Tractor, LEAF, SMETA, Irish Organic & seasonal-worker audits</p></div>
            <button onClick={() => setShowAddAudit(true)} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>+ New Audit</button>
          </div>
          <div style={{ padding: "10px 14px", borderRadius: 10, background: C.accentSoft, border: `1px solid ${C.border}`, color: C.textMuted, fontSize: 12.5, lineHeight: 1.6, marginBottom: 22 }}>
            <strong style={{ color: C.text }}>Prepare once, comply many.</strong> A single checklist where every requirement is tagged with the schemes it satisfies. Fill in the evidence once — filter or export per scheme when each auditor arrives. Items marked <span style={{ color: C.accent, fontWeight: 600 }}>Auto</span> verify themselves live from your worker records, signed contracts, SOP reviews and onboarding data.
          </div>
          {audits.length === 0 ? (
            <div style={{ ...card, textAlign: "center", padding: 48, color: C.textMuted }}>No audits yet. Create one to start tracking readiness.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 14 }}>
              {audits.map(a => { const pct = auditProgress(a, auditCtx); const attn = (a.items || []).filter(i => auditItemStatus(i, auditCtx) === "attention").length;
                return (<div key={a.id} onClick={() => { setSelAuditId(a.id); setView("auditDetail"); }} style={{ ...card, cursor: "pointer", transition: "border-color 0.2s" }} onMouseEnter={e => e.currentTarget.style.borderColor = C.accent} onMouseLeave={e => e.currentTarget.style.borderColor = C.border}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div style={{ flex: 1 }}><Badge color={C.accent} bg={C.accentSoft}>Combined</Badge><div style={{ fontWeight: 700, fontSize: 15, margin: "10px 0 2px" }}>{a.title}</div><div style={{ color: C.textMuted, fontSize: 12 }}>{a.auditDate ? `📅 ${a.auditDate}` : "Date not set"}</div></div>
                    <Ring percent={pct} size={48} stroke={4} color={pct === 100 ? C.green : pct >= 50 ? C.amber : C.red} />
                  </div>
                  <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 5 }}>{Object.entries(AUDIT_SCHEME_TAGS).map(([k, s]) => { const p = auditSchemeProgress(a, k, auditCtx); return (<span key={k} title={`${s.name}: ${p ? p.pct + "% ready" : "n/a"}`} style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 99, color: s.color, background: `${s.color}1a` }}>{s.short} {p ? `${p.pct}%` : "—"}</span>); })}</div>
                  <div style={{ marginTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12, color: C.textMuted }}>{(a.items || []).length} requirements</span>
                    {attn > 0 ? <Badge color={C.red} bg={C.redSoft}>{attn} need attention</Badge> : <Badge color={C.green} bg={C.greenSoft}>{pct}% ready</Badge>}
                  </div>
                </div>); })}
            </div>
          )}
          {showAddAudit && <Modal onClose={() => setShowAddAudit(false)}>
            <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>New Audit</h3>
            <p style={{ color: C.textMuted, fontSize: 12.5, lineHeight: 1.6, marginBottom: 18 }}>Creates one combined checklist covering all schemes (Red Tractor, LEAF, SMETA, Irish Organic & seasonal-worker). You can filter and export per scheme afterwards.</p>
            <div style={{ marginBottom: 12 }}><label style={lbl}>Audit Title</label><input value={naTitle} onChange={e => setNaTitle(e.target.value)} placeholder={`e.g. Compliance Audit ${new Date().getFullYear()}`} style={inp} /></div>
            <div style={{ marginBottom: 16 }}><label style={lbl}>Audit Date (optional)</label><input type="date" value={naDate} onChange={e => setNaDate(e.target.value)} style={inp} /></div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button onClick={() => setShowAddAudit(false)} style={{ padding: "9px 18px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.cancel}</button><button onClick={addAudit} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Create</button></div>
          </Modal>}
        </div>)}

        {/* ═══ AUDIT DETAIL (Manager) ═══ */}
        {view === "auditDetail" && (() => {
          const audit = audits.find(a => a.id === selAuditId);
          if (!audit) return <div style={{ ...card, textAlign: "center", color: C.textMuted }}>Audit not found.<div style={{ marginTop: 12 }}><button onClick={() => setView("audits")} style={nb(false)}>← Back to Audits</button></div></div>;
          const pct = auditProgress(audit, auditCtx);
          const sections = UNIFIED_FRAMEWORK;
          const shownItems = (audit.items || []).filter(i =>
            (auditFilterSec === "all" || i.section === auditFilterSec) &&
            (auditFilterScheme === "all" || (i.schemes || []).includes(auditFilterScheme)));
          return (<div>
            <button onClick={() => setView("audits")} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 18, padding: 0 }}>← Back to Audits</button>
            <div style={{ ...card, marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <Badge color={C.accent} bg={C.accentSoft}>Combined Audit</Badge>
                  <h2 style={{ fontSize: 22, fontWeight: 700, margin: "10px 0 4px" }}>{audit.title}</h2>
                  <div style={{ color: C.textMuted, fontSize: 13 }}>Covers all schemes{audit.auditDate ? ` · 📅 ${audit.auditDate}` : ""}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                  <div style={{ textAlign: "center" }}><Ring percent={pct} size={56} stroke={5} color={pct === 100 ? C.green : pct >= 50 ? C.amber : C.red} /><div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>{pct}% ready</div></div>
                </div>
              </div>
              {/* Per-scheme readiness summary — the "comply many" payoff */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8, marginTop: 16 }}>
                {Object.entries(AUDIT_SCHEME_TAGS).map(([k, s]) => { const p = auditSchemeProgress(audit, k, auditCtx); const pp = p ? p.pct : 0; return (
                  <div key={k} onClick={() => setAuditFilterScheme(auditFilterScheme === k ? "all" : k)} title="Filter by this scheme" style={{ padding: "10px 12px", borderRadius: 10, background: C.surfaceAlt, border: `1px solid ${auditFilterScheme === k ? s.color : C.border}`, cursor: "pointer" }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: s.color }}>{s.name}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                      <div style={{ flex: 1, height: 5, background: C.border, borderRadius: 99, overflow: "hidden" }}><div style={{ width: `${pp}%`, height: "100%", background: pp === 100 ? C.green : pp >= 50 ? C.amber : C.red, borderRadius: 99 }} /></div>
                      <span style={{ fontSize: 10, fontFamily: "'JetBrains Mono', monospace", color: C.textMuted }}>{p ? `${p.ready}/${p.total}` : "—"}</span>
                    </div>
                  </div>); })}
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap", alignItems: "center" }}>
                <select value={exportScope} onChange={e => setExportScope(e.target.value)} style={{ padding: "9px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
                  <option value="all">All schemes</option>
                  {Object.entries(AUDIT_SCHEME_TAGS).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}
                </select>
                <button onClick={() => exportAuditPack(audit, auditCtx, emps, docs, exportScope)} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "rgba(34,197,94,0.15)", color: C.green, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>📊 Export Audit Pack</button>
                <select value={audit.status} onChange={e => saveAudit({ ...audit, status: e.target.value })} style={{ padding: "9px 12px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt, color: C.text, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
                  <option value="planning">Planning</option><option value="in_progress">In Progress</option><option value="complete">Complete</option>
                </select>
                <button onClick={() => { if (window.confirm(`Delete audit "${audit.title}"?`)) removeAudit(audit.id); }} style={{ marginLeft: "auto", padding: "9px 14px", borderRadius: 8, border: "none", background: C.redSoft, color: C.red, fontWeight: 600, fontSize: 12, cursor: "pointer" }}>Delete</button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: C.textDim, textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 600, marginRight: 4 }}>Scheme:</span>
              <button onClick={() => setAuditFilterScheme("all")} style={{ ...nb(auditFilterScheme === "all"), padding: "5px 11px", fontSize: 12 }}>All</button>
              {Object.entries(AUDIT_SCHEME_TAGS).map(([k, s]) => (<button key={k} onClick={() => setAuditFilterScheme(k)} style={{ padding: "5px 11px", borderRadius: 8, border: "none", fontWeight: 600, fontSize: 12, cursor: "pointer", color: auditFilterScheme === k ? "#fff" : s.color, background: auditFilterScheme === k ? s.color : `${s.color}1a` }}>{s.name}</button>))}
            </div>
            <div style={{ display: "flex", gap: 6, marginBottom: 18, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: C.textDim, textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 600, marginRight: 4 }}>Category:</span>
              <button onClick={() => setAuditFilterSec("all")} style={{ ...nb(auditFilterSec === "all"), padding: "5px 11px", fontSize: 12 }}>All</button>
              {sections.map(s => (<button key={s.id} onClick={() => setAuditFilterSec(s.id)} style={{ ...nb(auditFilterSec === s.id), padding: "5px 11px", fontSize: 12 }}>{s.name}</button>))}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {shownItems.map(item => {
                const eff = auditItemStatus(item, auditCtx); const st = AUDIT_STAT[eff];
                const ev = item.auto ? autoEvaluateAudit(item.auto, emps, docs, obSubs) : null;
                return (<div key={item.id} style={{ ...card, padding: "16px 18px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{item.req}{item.auto && <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 700, color: C.accent, background: C.accentSoft, padding: "2px 7px", borderRadius: 99, textTransform: "uppercase", letterSpacing: 0.5 }}>Auto</span>}</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>{(item.schemes || []).map(k => { const s = AUDIT_SCHEME_TAGS[k]; if (!s) return null; return <span key={k} title={s.name} style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 6px", borderRadius: 99, color: s.color, background: `${s.color}1a` }}>{s.short}</span>; })}</div>
                      {item.guidance && <div style={{ fontSize: 12, color: C.textMuted, marginTop: 6, lineHeight: 1.55 }}>{item.guidance}</div>}
                      {ev && <div style={{ fontSize: 12, color: st.color, marginTop: 6, fontWeight: 500 }}>● {ev.detail}</div>}
                    </div>
                    {item.auto
                      ? <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}><Badge color={st.color} bg={st.bg}>{st.label}{ev?.metric ? ` · ${ev.metric}` : ""}</Badge><button onClick={() => updateAuditItem(audit.id, item.id, { status: item.status === "na" ? "not_started" : "na" })} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.textMuted, padding: "3px 8px", borderRadius: 6, fontSize: 10, fontWeight: 600, cursor: "pointer" }}>{item.status === "na" ? "Use auto" : "Mark N/A"}</button></div>
                      : <button onClick={() => cycleAuditStatus(audit.id, item)} title="Click to change status" style={{ border: "none", cursor: "pointer", padding: "4px 12px", borderRadius: 99, fontSize: 11, fontWeight: 600, color: st.color, background: st.bg }}>{st.label} ▾</button>}
                  </div>
                  <div style={{ marginTop: 12 }}>
                    {auditFolderUrl(item.id) && <a href={auditFolderUrl(item.id)} target="_blank" rel="noopener noreferrer" title="Open this requirement's OneDrive evidence folder" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: C.accent, textDecoration: "none", background: C.accentSoft, border: `1px solid ${C.border}`, padding: "6px 11px", borderRadius: 7, marginBottom: 8, marginRight: 8 }}>📁 Evidence folder ↗</a>}
                    {(item.evidence || []).length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 8 }}>{(item.evidence || []).map((e, idx) => (<div key={idx} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, background: C.surfaceAlt, borderRadius: 7, padding: "6px 10px" }}><span style={{ flex: 1 }}>{e.type === "link" ? <a href={e.url} target="_blank" rel="noopener noreferrer" style={{ color: C.accent, textDecoration: "none" }}>🔗 {e.label} ↗</a> : <span style={{ color: C.text }}>📝 {e.text}</span>}</span><button onClick={() => removeAuditEvidence(audit.id, item.id, idx)} style={{ background: "transparent", border: "none", color: C.textDim, cursor: "pointer", fontSize: 14 }}>✕</button></div>))}</div>}
                    {evDraft.itemId === item.id ? (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        <input value={evDraft.label} onChange={e => setEvDraft({ ...evDraft, label: e.target.value })} placeholder="Label / note" style={{ ...inp, flex: 1, minWidth: 120, padding: "7px 10px", fontSize: 12 }} />
                        <input value={evDraft.url} onChange={e => setEvDraft({ ...evDraft, url: e.target.value })} placeholder="Link URL (optional)" style={{ ...inp, flex: 1, minWidth: 120, padding: "7px 10px", fontSize: 12 }} />
                        <button onClick={() => addAuditEvidence(audit.id, item.id)} style={{ padding: "7px 14px", borderRadius: 7, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 12, cursor: "pointer" }}>Add</button>
                        <button onClick={() => setEvDraft({ itemId: null, label: "", url: "" })} style={{ padding: "7px 12px", borderRadius: 7, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>{t.cancel}</button>
                      </div>
                    ) : (
                      <button onClick={() => setEvDraft({ itemId: item.id, label: "", url: "" })} style={{ background: "transparent", border: `1px dashed ${C.border}`, color: C.accent, padding: "6px 12px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>+ Add evidence</button>
                    )}
                    <textarea value={item.notes || ""} onChange={e => updateAuditItem(audit.id, item.id, { notes: e.target.value })} placeholder="Notes for the auditor…" rows={2} style={{ ...inp, marginTop: 8, resize: "vertical", fontSize: 12, lineHeight: 1.5 }} />
                  </div>
                </div>);
              })}
            </div>
          </div>);
        })()}

        {view === "mydocs" && (() => {
          const me = myStaffId ? emps.find(e => e.id === myStaffId) : null;
          return (<div style={{ maxWidth: 720 }}>
            <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>My documents</h2>
            {!me ? <div style={{ ...card, marginTop: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>Your login isn't linked to a staff record yet</div>
              <div style={{ color: C.textMuted, fontSize: 13, lineHeight: 1.6 }}>My documents shows the contracts, SOPs and onboarding forms on your own staff record. You're signed in as <strong style={{ color: C.text }}>{auth?.email || "this email"}</strong>, but no staff member has that email address. Once a staff record with this email exists, your documents will appear here.</div>
            </div> : <>
              <p style={{ color: C.textMuted, marginBottom: 20, fontSize: 13 }}>Your own contracts, SOPs and onboarding forms, {me.name}. Onboarding forms you submit go to a manager for approval.</p>
              {renderSelfDocs(me, mySubs)}
            </>}
          </div>);
        })()}

        {view === "mypay" && isSupervisor && <div style={{ maxWidth: 720 }}><MyPayCard rows={myPay} shifts={myShifts} t={t} lang={lang} /></div>}

        {view === "assistant" && isManager && <AssistantView emps={emps} docs={docs} obDocs={obDocs} obSubs={obSubs} />}

        {view === "detail" && sel && (() => {
          const ad = getAssignedDocs(docs, sel.id); const dp = docPct(sel.docChecks, ad);
          const showPick = sel.trackPickRate !== false;
          return (<div>
            <button onClick={() => setView("employees")} style={{ background: "transparent", border: "none", color: C.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 18, padding: 0 }}>{t.backToEmployees}</button>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20, flexWrap: "wrap", gap: 12 }}><div><h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 2 }}>{sel.name}{sel.archived ? " (Archived)" : ""}{sel.employmentType !== "permanent" ? <span style={{ marginLeft: 8, padding: "2px 8px", borderRadius: 5, fontSize: 12, fontWeight: 600, background: sel.employmentType === "seasonal" ? C.amberSoft : C.accentSoft, color: sel.employmentType === "seasonal" ? C.amber : C.accent }}>{sel.employmentType}</span> : ""}</h2><div style={{ color: C.textMuted, fontSize: 13 }}>{roleLabel(sel.role)}{sel.username ? ` · @${sel.username}` : ""} · {t.startDate}: {sel.startDate || "—"}{sel.endDate ? ` · End: ${sel.endDate}` : ""}</div></div><div style={{ display: "flex", gap: 8 }}>{isManager && <button onClick={() => openEditEmp(sel)} style={{ padding: "7px 14px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.accentSoft, color: C.accent, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>Edit</button>}{isManager && <button onClick={async () => { if (sel.archived) openRestore(sel); else await saveEmp({ ...sel, archived: true }); }} style={{ padding: "7px 14px", borderRadius: 7, border: `1px solid ${C.border}`, background: sel.archived ? C.greenSoft : C.amberSoft, color: sel.archived ? C.green : C.amber, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{sel.archived ? "Restore" : "Archive"}</button>}{isManager && <button onClick={async () => { await saveEmp({ ...sel, trackPickRate: !showPick }); }} style={{ padding: "7px 14px", borderRadius: 7, border: `1px solid ${C.border}`, background: showPick ? C.accentSoft : "transparent", color: showPick ? C.accent : C.textDim, fontWeight: 600, fontSize: 11, cursor: "pointer" }}>{showPick ? "✓ " : ""}{t.pickRate}</button>}{isManager && <button onClick={() => { if (window.confirm(`${t.remove} ${sel.name}?`)) remE(sel.id); }} style={{ background: C.redSoft, border: "none", color: C.red, padding: "7px 16px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>{t.removeEmployee}</button>}</div></div>
            <div style={{ display: "grid", gridTemplateColumns: showPick ? "1fr 1fr" : "1fr", gap: 18 }}>
              {showPick && <div style={card}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}><div><div style={{ fontWeight: 700, fontSize: 15 }}>{t.pickRateHistory}</div><div style={{ color: C.textMuted, fontSize: 12, marginTop: 2 }}>{t.weeklyTracking}</div></div>{isManager && <button onClick={() => openAddWeek(sel)} style={{ padding: "7px 14px", borderRadius: 7, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 12, cursor: "pointer" }}>{t.addWeek}</button>}</div><div style={{ overflowX: "auto", marginBottom: 8 }}><PickChart history={sel.pickHistory} width={420} height={160} t={t} /></div>{sel.pickHistory.length > 0 && <div style={{ maxHeight: 140, overflowY: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}><thead><tr style={{ borderBottom: `1px solid ${C.border}` }}><th style={{ fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600, padding: "6px 8px", textAlign: "left", whiteSpace: "nowrap" }}>{t.wk}</th><th style={{ fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600, padding: "6px 8px", textAlign: "left", whiteSpace: "nowrap" }}>{t.week}</th><th style={{ fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600, padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }}>{t.rate}</th><th style={{ fontSize: 11, color: C.textMuted, textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 600, padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }}>{t.target}</th><th style={{ width: 28 }}></th></tr></thead><tbody>{[...sel.pickHistory].reverse().map((p, i) => { const tgt = getTarget(p.wk); const met = p.rate >= tgt; return (<tr key={i} style={{ borderBottom: `1px solid ${C.border}` }}><td style={{ padding: "6px 8px", fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: C.textMuted }}>{p.wk}</td><td style={{ padding: "6px 8px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: C.textDim }}>{p.date}</td><td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: met ? C.green : C.red }}>{typeof p.rate === "number" ? p.rate.toFixed(1) : p.rate}</td><td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: C.targetYellow }}>{typeof tgt === "number" ? tgt.toFixed(1) : tgt}</td><td style={{ padding: "6px 4px", textAlign: "right" }}>{isManager && <button onClick={async () => { const newHist = sel.pickHistory.filter((_, j) => j !== sel.pickHistory.length - 1 - i); await saveEmp({ ...sel, pickHistory: newHist }); }} style={{ background: "transparent", border: "none", color: C.textDim, cursor: "pointer", fontSize: 11 }}>✕</button>}</td></tr>); })}</tbody></table></div>}</div>}
              <div style={card}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}><div><div style={{ fontWeight: 700, fontSize: 15 }}>{t.docProgress}</div><div style={{ color: C.textMuted, fontSize: 12, marginTop: 2 }}>{t.assignedDocs}</div></div><div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}><Ring percent={dp} size={50} stroke={5} color={dp === 100 ? C.green : dp >= 50 ? C.amber : C.red} /><span style={{ position: "absolute", fontSize: 11, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>{dp}%</span></div></div>{ad.length === 0 && <div style={{ color: C.textDim }}>{t.noDocsAssigned}</div>}<div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 300, overflowY: "auto" }}>{["sop", "contract"].map(type => { const td = ad.filter(d => d.type === type); if (!td.length) return null; return (<div key={type}><div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, margin: "8px 0 6px" }}>{type === "sop" ? t.sopsDocs : t.contractsDocs}</div>{td.map(doc => <EmpDocItem key={doc.id} doc={doc} emp={sel} isMgr={true} />)}</div>); })}</div></div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18, marginTop: 18 }}>
              <div style={card}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><label style={lbl}>{t.managerNotes}</label>{sel.phone && sel.notes && <a href={`https://wa.me/${sel.phone.replace(/[^0-9+]/g, "").replace(/^\+/, "")}?text=${encodeURIComponent(sel.notes)}`} target="_blank" rel="noopener noreferrer" style={{ padding: "4px 10px", borderRadius: 6, border: `1px solid ${C.border}`, background: "rgba(37,211,102,0.1)", color: "#25d366", fontWeight: 600, fontSize: 11, textDecoration: "none", display: "flex", alignItems: "center", gap: 4 }}>💬 WhatsApp</a>}</div><div style={{ fontSize: 11, color: C.textDim, marginBottom: 6 }}>✓ {t.employees.toLowerCase()} can see</div><textarea value={sel.notes || ""} readOnly={!isManager} onChange={e => { if (isManager) updE(sel.id, { notes: e.target.value }); }} placeholder={t.notesPlaceholder} rows={4} style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} onBlur={() => { if (isManager) saveEmp(sel); }} /></div>
              {isManager && <div style={{ ...card, borderColor: "rgba(239,68,68,0.2)" }}><label style={{ ...lbl, color: C.red }}>{t.privateNotes}</label><div style={{ fontSize: 11, color: C.textDim, marginBottom: 6 }}>🔒</div><textarea value={sel.privateNotes || ""} onChange={e => updE(sel.id, { privateNotes: e.target.value })} placeholder={t.privateNotesPlaceholder} rows={4} style={{ ...inp, resize: "vertical", lineHeight: 1.5, borderColor: "rgba(239,68,68,0.15)" }} onBlur={() => saveEmp(sel)} /></div>}
            </div>
            {isManager && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}><button onClick={() => runCompliancePDF([sel], true)} disabled={pdfBusy} style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: "rgba(239,68,68,0.13)", color: "#f87171", fontWeight: 600, fontSize: 12, cursor: pdfBusy ? "wait" : "pointer", opacity: pdfBusy ? 0.6 : 1 }}>{pdfBusy ? "Building PDF…" : `📄 Compliance PDF for ${sel.name.split(" ")[0]}`}</button></div>}
            {isManager && <ComplianceCard key={sel.id} emp={sel} onSaved={() => refreshEmps && refreshEmps()} />}
            {seasonEmpId && (() => { const se = emps.find(e => e.id === seasonEmpId); if (!se) return null; return (<Modal onClose={() => !seasonBusy && setSeasonEmpId(null)}><h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Restore {se.name}</h3><div style={{ color: C.textMuted, fontSize: 12, marginBottom: 16, lineHeight: 1.5 }}>Returning for a new season? Start fresh: last season's pick rates, document sign-offs and onboarding are archived, and they redo onboarding and documents. Start date is not changed.</div><div style={{ marginBottom: 12 }}><label style={lbl}>Starting week for pick rate</label><input type="number" min="1" value={seasonWeek} onChange={e => setSeasonWeek(e.target.value)} style={inp} />{parseInt(seasonWeek) > 0 && <div style={{ fontSize: 11, color: C.targetYellow, marginTop: 4 }}>{t.target}: {getTarget(parseInt(seasonWeek))} kg/hr</div>}</div><div style={{ marginBottom: 16 }}><label style={lbl}>Contract end date (optional)</label><input type="date" value={seasonEnd} onChange={e => setSeasonEnd(e.target.value)} style={inp} /></div>{seasonErr && <div style={{ color: C.red, fontSize: 12, marginBottom: 12 }}>{seasonErr}</div>}<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><button disabled={seasonBusy} onClick={startNewSeason} style={{ flex: 1, padding: "10px 14px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: seasonBusy ? "wait" : "pointer", opacity: seasonBusy ? 0.6 : 1 }}>{seasonBusy ? "Working…" : "Start New Season"}</button><button disabled={seasonBusy} onClick={restoreAsIs} style={{ flex: 1, padding: "10px 14px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.text, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Restore as-is</button></div></Modal>); })()}
            {showAP && <Modal onClose={() => setShowAP(false)}><h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>{t.addPickRate}</h3><div style={{ marginBottom: 12 }}><label style={lbl}>{t.weekNumber}</label><input type="number" min="1" value={nPW} onChange={e => sNPW(e.target.value)} placeholder="e.g. 5" style={inp} />{nPW && parseInt(nPW) > 0 && <div style={{ fontSize: 11, color: C.targetYellow, marginTop: 4 }}>{t.target}: {getTarget(parseInt(nPW))} kg/hr</div>}</div><div style={{ marginBottom: 12 }}><label style={lbl}>{t.weekEnding}</label><input type="date" value={nPD} onChange={e => sNPD(e.target.value)} style={inp} /></div><div style={{ marginBottom: 20 }}><label style={lbl}>{t.pickRate0100}</label><input type="number" min="0" max="35" step="0.1" value={nPR} onChange={e => sNPR(e.target.value)} placeholder="e.g. 18.5" style={inp} /></div><div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button onClick={() => setShowAP(false)} style={{ padding: "9px 18px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.cancel}</button><button onClick={addPk} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: nPR && nPW ? 1 : 0.4 }}>{t.add}</button></div></Modal>}
            {showEditEmp && <Modal onClose={() => setShowEditEmp(false)}>
              <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>Edit Employee</h3>
              <div style={{ marginBottom: 12 }}><label style={lbl}>{t.fullName}</label><input value={editName} onChange={e => setEditName(e.target.value)} style={inp} /></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>Username</label><input value={editUsername} onChange={e => setEditUsername(e.target.value)} style={inp} /></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>{t.role}</label><select value={editRole} onChange={e => setEditRole(e.target.value)} style={inp}>{ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}{isLegacyRole(editRole) && <option value={editRole}>{editRole} (legacy)</option>}</select></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>{t.pinForSignIn}</label><input value={editPin} onChange={e => setEditPin(e.target.value.replace(/\D/g, ""))} style={inp} /></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>Phone (WhatsApp)</label><input value={editPhone} onChange={e => setEditPhone(e.target.value)} placeholder="+447700900123" style={inp} /></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>Account Type</label><div style={{ display: "flex", gap: 8 }}>{["employee", "supervisor", "manager"].map(r => (<button key={r} onClick={() => setEditAccType(r)} style={{ flex: 1, padding: "9px", borderRadius: 8, border: `1px solid ${editAccType === r ? C.accent : C.border}`, background: editAccType === r ? C.accentSoft : "transparent", color: editAccType === r ? C.accent : C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer", textTransform: "capitalize" }}>{r}</button>))}</div></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>Employment Type</label><div style={{ display: "flex", gap: 8 }}>{["permanent", "seasonal", "casual"].map(et => (<button key={et} onClick={() => setEditEmpType(et)} style={{ flex: 1, padding: "9px", borderRadius: 8, border: `1px solid ${editEmpType === et ? C.accent : C.border}`, background: editEmpType === et ? C.accentSoft : "transparent", color: editEmpType === et ? C.accent : C.textMuted, fontWeight: 600, fontSize: 12, cursor: "pointer", textTransform: "capitalize" }}>{et}</button>))}</div></div>
              <div style={{ marginBottom: 12 }}><label style={lbl}>{t.startDate}</label><input type="date" value={editStartDate} onChange={e => setEditStartDate(e.target.value)} style={inp} /></div>
              {editEmpType === "seasonal" && <div style={{ marginBottom: 12 }}><label style={lbl}>Contract End Date</label><input type="date" value={editEndDate} onChange={e => setEditEndDate(e.target.value)} style={inp} /></div>}
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button onClick={() => setShowEditEmp(false)} style={{ padding: "9px 18px", borderRadius: 8, border: `1px solid ${C.border}`, background: "transparent", color: C.textMuted, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.cancel}</button><button onClick={saveEditEmp} style={{ padding: "9px 22px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: editName.trim() && editPin.trim() ? 1 : 0.4 }}>Save</button></div>
            </Modal>}
          </div>);
        })()}
      </div>
      {viewSig && <Modal onClose={() => setViewSig(null)}><h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>{t.signature}</h3><img src={viewSig} alt="Sig" style={{ width: "100%", borderRadius: 8, border: `1px solid ${C.border}`, background: C.surfaceAlt }} /><div style={{ textAlign: "right", marginTop: 12 }}><button onClick={() => setViewSig(null)} style={{ padding: "8px 18px", borderRadius: 7, border: "none", background: C.accent, color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.close}</button></div></Modal>}
    </div>
  );
}
