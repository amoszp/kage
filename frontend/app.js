const API = "/api/reminders";
const AUTH_API = "/api/auth";
const ARCHIVE_THRESHOLD_MONTHS = 3;
const MONTH_ABBR = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
const MONTHS = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
const WEEKDAYS = ["DOMINGO", "LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO"];
const WEEKDAYS_SHORT = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
// Default alerts (Kanbate #54): 3 days and 1 day before, at 09:00.
const DEFAULT_ALERT_DAYS = [3, 1];
const DEFAULT_ALERT_TIME = "09:00";
const NEW_REMINDER_TIME = "09:00";

const viewCalendar = document.getElementById("view-calendar");
const viewList = document.getElementById("view-list");
const viewLogin = document.getElementById("view-login");
const loginForm = document.getElementById("login-form");
const loginUsername = document.getElementById("login-username");
const loginPassword = document.getElementById("login-password");
const loginError = document.getElementById("login-error");
const btnLogin = document.getElementById("btn-login");
const viewSignup = document.getElementById("view-signup");
const signupForm = document.getElementById("signup-form");
const signupName = document.getElementById("signup-name");
const signupUsername = document.getElementById("signup-username");
const signupPassword = document.getElementById("signup-password");
const signupPassword2 = document.getElementById("signup-password2");
const signupError = document.getElementById("signup-error");
const btnSignup = document.getElementById("btn-signup");

const btnAccount = document.getElementById("btn-account");
const btnToggleDone = document.getElementById("btn-toggle-done");
const accountSheetBackdrop = document.getElementById("account-sheet-backdrop");
const accountSheet = document.getElementById("account-sheet");
const accountSheetTitle = document.getElementById("account-sheet-title");
const accountSheetClose = document.getElementById("account-sheet-close");
const btnLogout = document.getElementById("btn-logout");
const listContent = document.getElementById("list-content");

const formBackdrop = document.getElementById("form-backdrop");
const formSheet = document.getElementById("form-sheet");
const formTitle = document.getElementById("form-title");
const formError = document.getElementById("form-error");
const alertsList = document.getElementById("alerts-list");
const alertRowTemplate = document.getElementById("alert-row-template");
const inputTitle = document.getElementById("input-title");
const inputDate = document.getElementById("input-date");
const inputTime = document.getElementById("input-time");
const inputDefaults = document.getElementById("input-defaults");
const defaultsSub = document.getElementById("defaults-sub");

const btnNew = document.getElementById("btn-new");
const btnBack = document.getElementById("btn-back");
const btnAddAlert = document.getElementById("btn-add-alert");
const btnSave = document.getElementById("btn-save");
const btnDelete = document.getElementById("btn-delete");
const btnComplete = document.getElementById("btn-complete");

const bottomNav = document.getElementById("bottom-nav");
const tabCalendar = document.getElementById("tab-calendar");
const tabList = document.getElementById("tab-list");

const calPrev = document.getElementById("cal-prev");
const calNext = document.getElementById("cal-next");
const calMonthLabel = document.getElementById("cal-month-label");
const calGrid = document.getElementById("cal-grid");
const calDay = document.getElementById("cal-day");
const calTodayBtn = document.getElementById("cal-today-btn");

const subtabUpcoming = document.getElementById("subtab-upcoming");
const subtabPast = document.getElementById("subtab-past");
const btnToggleArchived = document.getElementById("btn-toggle-archived");

const monthSheetBackdrop = document.getElementById("month-sheet-backdrop");
const monthSheet = document.getElementById("month-sheet");
const monthSheetClose = document.getElementById("month-sheet-close");
const msheetYearLabel = document.getElementById("msheet-year-label");
const msheetPrevYear = document.getElementById("msheet-prev-year");
const msheetNextYear = document.getElementById("msheet-next-year");
const msheetGrid = document.getElementById("msheet-grid");

const toastEl = document.getElementById("toast");
const toastText = document.getElementById("toast-text");
const toastUndo = document.getElementById("toast-undo");

let editingId = null;
let editingReminder = null;
let activeTab = "calendar"; // "calendar" | "list"
let listSubTab = "upcoming"; // "upcoming" | "past"
let showArchived = false;
let calendarCursor = new Date();
let selectedDate = null; // "YYYY-MM-DD"; today until a day is tapped
let monthSheetYear = calendarCursor.getFullYear();
let allReminders = [];
let previousMainDateTime = null;
let editingCompleted = false;
let currentUser = null;

// Calendar: show reminders marked as done (washed yellow) or hide them.
// Remembered per device; storage can be unavailable (private mode).
const SHOW_DONE_KEY = "kage-calendar-show-done";
let showDoneInCalendar = true;
try {
  showDoneInCalendar = localStorage.getItem(SHOW_DONE_KEY) !== "0";
} catch (err) {}

// ---------- helpers ----------

function pad2(n) {
  return String(n).padStart(2, "0");
}

// All date/time inputs are local wall-clock values, so every helper here
// formats using local getters — never toISOString(), which is UTC and
// silently shifts dates/times across timezone offsets.
function toDateInput(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function toTimeInput(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function parseDate(dateStr) {
  return new Date(dateStr + "T00:00:00");
}

function todayStr() {
  return toDateInput(new Date());
}

function archiveThresholdStr() {
  const d = new Date();
  d.setMonth(d.getMonth() - ARCHIVE_THRESHOLD_MONTHS);
  return toDateInput(d);
}

function isArchived(reminder) {
  return reminder.date < archiveThresholdStr();
}

// A completed reminder counts as past even if its date is still ahead.
function isDone(reminder) {
  return Boolean(reminder.completedAt);
}

function isPast(reminder, today = todayStr()) {
  return isDone(reminder) || reminder.date < today;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/** "MIÉRCOLES 4 NOV" (long) or "MIÉ 4 NOV" (short), plus "· HOY" for today. */
function formatDayLabel(dateStr, short = false) {
  const d = parseDate(dateStr);
  const day = short ? WEEKDAYS_SHORT[d.getDay()] : WEEKDAYS[d.getDay()];
  return `${day} ${d.getDate()} ${MONTH_ABBR[d.getMonth()]}${dateStr === todayStr() ? " · HOY" : ""}`;
}

/** "4 nov, 09:00" for toasts. */
function formatShort(dateStr, time) {
  const d = parseDate(dateStr);
  return `${d.getDate()} ${MONTH_ABBR[d.getMonth()].toLowerCase()}, ${time}`;
}

/**
 * What an alert is, relative to its reminder: "A la hora", "2 horas antes",
 * "Mismo día", "1 día antes", "3 días antes"... Computed from the times, so
 * older stored labels ("Mismo momento") show the same way.
 */
function alertLabel(eventDate, eventTime, fire) {
  if (!eventDate || !eventTime || !fire || isNaN(fire.getTime())) return "—";
  const event = new Date(`${eventDate}T${eventTime}:00`);
  const minutes = Math.round((event - fire) / 60000);
  if (minutes === 0) return "A la hora";
  const dayOf = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((dayOf(event) - dayOf(fire)) / 86400000);
  if (days === 0) {
    if (minutes > 0 && minutes < 60) return `${minutes} min antes`;
    if (minutes > 0 && minutes % 60 === 0) return minutes === 60 ? "1 hora antes" : `${minutes / 60} horas antes`;
    return "Mismo día";
  }
  if (days === 1) return "1 día antes";
  if (days > 1) return `${days} días antes`;
  return days === -1 ? "1 día después" : `${-days} días después`;
}

// ---------- toast (with Deshacer) ----------

let toastTimer = null;
let toastUndoFn = null;
function showToast(text, undo, ms = undo ? 5000 : 2200) {
  toastText.textContent = text;
  toastUndoFn = undo || null;
  toastUndo.classList.toggle("hidden", !undo);
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
function hideToast() {
  toastEl.classList.add("hidden");
  toastUndoFn = null;
}

// ---------- navigation ----------

function hideAllViews() {
  viewLogin.classList.add("hidden");
  viewSignup.classList.add("hidden");
  viewCalendar.classList.add("hidden");
  viewList.classList.add("hidden");
}

function showCalendar() {
  hideAllViews();
  viewCalendar.classList.remove("hidden");
  bottomNav.classList.remove("hidden");
  activeTab = "calendar";
  tabCalendar.classList.add("active");
  tabList.classList.remove("active");
  tabCalendar.setAttribute("aria-current", "page");
  tabList.removeAttribute("aria-current");
  renderCalendar();
}

function showList() {
  hideAllViews();
  viewList.classList.remove("hidden");
  bottomNav.classList.remove("hidden");
  activeTab = "list";
  tabList.classList.add("active");
  tabCalendar.classList.remove("active");
  tabList.setAttribute("aria-current", "page");
  tabCalendar.removeAttribute("aria-current");
  showArchived = false;
  setListSubTab("upcoming");
}

function setListSubTab(subTab) {
  listSubTab = subTab;
  subtabUpcoming.classList.toggle("active", subTab === "upcoming");
  subtabPast.classList.toggle("active", subTab === "past");
  btnToggleArchived.classList.toggle("hidden", subTab !== "past");
  updateArchiveToggleState();
  renderList();
}

function updateArchiveToggleState() {
  btnToggleArchived.classList.toggle("active", showArchived);
  btnToggleArchived.setAttribute("aria-label", showArchived ? "Ocultar archivados" : "Mostrar archivados");
}

function renderActive() {
  if (activeTab === "list") renderList();
  else renderCalendar();
}

// ---------- cards ----------

/** Time box | title + alert tags (tap to edit) | tick (done / pending). */
function buildCard(reminder) {
  const done = isDone(reminder);
  const card = document.createElement("div");
  card.className = done ? "reminder-card done" : "reminder-card";

  const tags = [...new Set(reminder.alerts.map((a) => alertLabel(reminder.date, reminder.time, new Date(a.fireAt))))];
  card.innerHTML = `
    <div class="time">${reminder.time}</div>
    <button class="body" type="button" aria-label="Editar ${escapeHtml(reminder.title)}">
      <span class="title">${escapeHtml(reminder.title)}</span>
      <span class="tags">${tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</span>
    </button>
    <button class="card-check" type="button" aria-pressed="${done}" aria-label="${done ? "Marcar como pendiente" : "Marcar como hecho"}"><span class="tick" aria-hidden="true"></span></button>
  `;
  card.querySelector(".body").addEventListener("click", () => openForm(reminder));
  card.querySelector(".card-check").addEventListener("click", () => toggleDone(reminder));
  return card;
}

function newReminderButton(dateStr) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-primary btn-new-day";
  btn.textContent = "NUEVO RECORDATORIO";
  btn.addEventListener("click", () => openForm(null, dateStr));
  return btn;
}

// ---------- list view (upcoming / past, with archiving) ----------

function renderList() {
  const today = todayStr();
  let items;

  if (listSubTab === "past") {
    items = allReminders.filter((r) => isPast(r, today));
    if (!showArchived) items = items.filter((r) => !isArchived(r));
    items.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  } else {
    items = allReminders
      .filter((r) => !isPast(r, today))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  listContent.innerHTML = "";

  if (items.length === 0) {
    const msg = loadProblem || (listSubTab === "past" ? "No hay recordatorios pasados." : "No tienes recordatorios próximos.");
    listContent.innerHTML = `<p class="k-empty">${msg}</p>`;
  }

  const byDay = new Map();
  for (const r of items) {
    if (!byDay.has(r.date)) byDay.set(r.date, []);
    byDay.get(r.date).push(r);
  }

  for (const [date, dayItems] of byDay) {
    const label = document.createElement("h3");
    label.className = "day-label";
    label.textContent = formatDayLabel(date, true);
    listContent.appendChild(label);
    for (const reminder of dayItems) listContent.appendChild(buildCard(reminder));
  }

  if (listSubTab === "upcoming") listContent.appendChild(newReminderButton(today));
}

// ---------- calendar view ----------

/** What the calendar shows: done reminders only if wanted. */
function calendarReminders() {
  return showDoneInCalendar ? allReminders : allReminders.filter((r) => !isDone(r));
}

function updateDoneToggle() {
  btnToggleDone.classList.toggle("active", showDoneInCalendar);
  btnToggleDone.setAttribute("aria-label", showDoneInCalendar ? "Ocultar hechos" : "Mostrar hechos");
}

function toggleDoneInCalendar() {
  showDoneInCalendar = !showDoneInCalendar;
  try {
    localStorage.setItem(SHOW_DONE_KEY, showDoneInCalendar ? "1" : "0");
  } catch (err) {}
  showToast(showDoneInCalendar ? "Mostrando hechos" : "Ocultando hechos");
  renderCalendar();
}

function selectDay(dateStr) {
  selectedDate = dateStr;
  renderCalendar();
}

function renderCalendar() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  const today = todayStr();
  if (!selectedDate) selectedDate = today;

  calMonthLabel.textContent = `${MONTHS[month]} ${year}`;

  const now = new Date();
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();
  calTodayBtn.classList.toggle("hidden", isCurrentMonth && selectedDate === today);

  updateDoneToggle();
  const remindersByDate = new Map();
  for (const r of calendarReminders()) {
    if (!remindersByDate.has(r.date)) remindersByDate.set(r.date, []);
    remindersByDate.get(r.date).push(r);
  }

  const firstOfMonth = new Date(year, month, 1);
  const startOffset = (firstOfMonth.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  calGrid.innerHTML = "";

  for (let i = 0; i < startOffset; i++) {
    const empty = document.createElement("div");
    empty.className = "cal-cell empty";
    calGrid.appendChild(empty);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${pad2(month + 1)}-${pad2(day)}`;
    const dayReminders = remindersByDate.get(dateStr) || [];
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cal-cell";
    cell.textContent = String(day);

    if (dateStr < today) cell.classList.add("past");
    if (dateStr === today) cell.classList.add("today");
    if (dateStr === selectedDate) cell.classList.add("selected");
    cell.setAttribute("aria-pressed", String(dateStr === selectedDate));

    const n = dayReminders.length;
    cell.setAttribute(
      "aria-label",
      `${day} de ${MONTHS[month].toLowerCase()}${dateStr === today ? ", hoy" : ""}${n ? `, ${n} ${n === 1 ? "recordatorio" : "recordatorios"}` : ""}`
    );

    if (n > 0) {
      cell.classList.add("has-items");
      // Every reminder that day is done: washed yellow instead of the full one.
      const allDone = dayReminders.every(isDone);
      if (allDone) cell.classList.add("all-done");
      if (n > 1) {
        const badge = document.createElement("span");
        badge.className = allDone ? "count-badge all-done" : "count-badge";
        badge.setAttribute("aria-hidden", "true");
        badge.textContent = String(n);
        cell.appendChild(badge);
      }
    }
    cell.addEventListener("click", () => selectDay(dateStr));
    calGrid.appendChild(cell);
  }

  renderSelectedDay(remindersByDate.get(selectedDate) || []);
}

/** The selected day's reminders under the grid, then the button to add one. */
function renderSelectedDay(dayReminders) {
  calDay.innerHTML = "";
  const head = document.createElement("h3");
  head.className = "day-label";
  head.textContent = formatDayLabel(selectedDate);
  calDay.appendChild(head);

  const sorted = [...dayReminders].sort((a, b) => a.time.localeCompare(b.time));
  if (sorted.length === 0) {
    const empty = document.createElement("p");
    empty.className = "k-empty";
    empty.textContent = loadProblem || "No hay recordatorios este día.";
    calDay.appendChild(empty);
  }
  for (const reminder of sorted) calDay.appendChild(buildCard(reminder));
  calDay.appendChild(newReminderButton(selectedDate));
}

// ---------- month / year picker sheet ----------

function openMonthSheet() {
  monthSheetYear = calendarCursor.getFullYear();
  renderMonthSheet();
  monthSheetBackdrop.classList.remove("hidden");
  monthSheet.classList.remove("hidden");
}

function closeMonthSheet() {
  monthSheetBackdrop.classList.add("hidden");
  monthSheet.classList.add("hidden");
}

function renderMonthSheet() {
  msheetYearLabel.textContent = String(monthSheetYear);
  msheetGrid.innerHTML = "";

  const now = new Date();

  for (let m = 0; m < 12; m++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "msheet-cell";
    cell.textContent = MONTH_ABBR[m];

    if (monthSheetYear === now.getFullYear() && m === now.getMonth()) cell.classList.add("current");
    if (monthSheetYear === calendarCursor.getFullYear() && m === calendarCursor.getMonth()) {
      cell.classList.add("selected");
    }

    cell.addEventListener("click", () => {
      calendarCursor = new Date(monthSheetYear, m, 1);
      closeMonthSheet();
      renderCalendar();
    });

    msheetGrid.appendChild(cell);
  }
}

// ---------- the reminder sheet (new / edit) ----------

function closeFormSheet() {
  formBackdrop.classList.add("hidden");
  formSheet.classList.add("hidden");
  editingId = null;
  editingReminder = null;
}

/** Kept for the session code: nothing else opens over the calendar now. */
function closeDaySheet() {
  closeFormSheet();
}

function openForm(reminder, dateStr) {
  alertsList.innerHTML = "";
  formError.textContent = "";

  if (reminder) {
    editingId = reminder.id;
    editingReminder = reminder;
    formTitle.textContent = "EDITAR RECORDATORIO";
    editingCompleted = isDone(reminder);
    btnComplete.textContent = editingCompleted ? "MARCAR COMO PENDIENTE" : "MARCAR COMO HECHO";
    btnComplete.classList.remove("hidden");
    btnDelete.classList.remove("hidden");
    inputTitle.value = reminder.title;
    inputDate.value = reminder.date;
    inputTime.value = reminder.time;
    const sorted = [...reminder.alerts].sort((a, b) => a.fireAt.localeCompare(b.fireAt));
    for (const alert of sorted) {
      const d = new Date(alert.fireAt);
      addAlertRow(toDateInput(d), toTimeInput(d), isDefaultAlert(reminder.date, d));
    }
    inputDefaults.checked = alertsList.querySelector(".alert-row.def") !== null;
  } else {
    editingId = null;
    editingReminder = null;
    formTitle.textContent = "NUEVO RECORDATORIO";
    btnDelete.classList.add("hidden");
    btnComplete.classList.add("hidden");
    editingCompleted = false;
    inputTitle.value = "";
    inputDate.value = dateStr || selectedDate || todayStr();
    inputTime.value = NEW_REMINDER_TIME;
    inputDefaults.checked = false;
    // One alert at the reminder's own time to start with.
    addAlertRow(inputDate.value, inputTime.value, false);
  }

  previousMainDateTime = getMainDateTime();
  refreshAlertRows();
  formBackdrop.classList.remove("hidden");
  formSheet.classList.remove("hidden");
  formSheet.querySelector(".form-content").scrollTop = 0;
  setTimeout(() => inputTitle.focus(), 30);
}

function getMainDateTime() {
  if (!inputDate.value || !inputTime.value) return null;
  return new Date(`${inputDate.value}T${inputTime.value}:00`);
}

function defaultAlertDate(dateStr, days) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() - days);
  const [h, m] = DEFAULT_ALERT_TIME.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

function isDefaultAlert(dateStr, fire) {
  return DEFAULT_ALERT_DAYS.some((days) => defaultAlertDate(dateStr, days).getTime() === fire.getTime());
}

/**
 * Moving the reminder moves its alerts by the same amount, so a relative
 * alert never detaches from it. Default alerts stay at 09:00 on their day.
 */
function handleMainDateTimeChange() {
  const newMain = getMainDateTime();

  if (previousMainDateTime && newMain) {
    const deltaMs = newMain.getTime() - previousMainDateTime.getTime();
    if (deltaMs !== 0) {
      for (const row of alertsList.querySelectorAll(".alert-row:not(.def)")) {
        const dateEl = row.querySelector(".alert-date");
        const timeEl = row.querySelector(".alert-time");
        if (!dateEl.value || !timeEl.value) continue;
        const shifted = new Date(`${dateEl.value}T${timeEl.value}:00`);
        shifted.setTime(shifted.getTime() + deltaMs);
        dateEl.value = toDateInput(shifted);
        timeEl.value = toTimeInput(shifted);
      }
    }
  }
  if (inputDefaults.checked) applyDefaults(true);

  previousMainDateTime = newMain;
  refreshAlertRows();
}

/** Adds (or removes) the default alerts, skipping any already in the past. */
function applyDefaults(on) {
  for (const row of alertsList.querySelectorAll(".alert-row.def")) row.remove();
  if (on && inputDate.value) {
    const now = new Date();
    const rows = [];
    for (const days of DEFAULT_ALERT_DAYS) {
      const fire = defaultAlertDate(inputDate.value, days);
      if (fire > now) rows.push(fire);
    }
    // Earliest first, at the top of the list.
    for (const fire of rows.reverse()) {
      const row = makeAlertRow(toDateInput(fire), toTimeInput(fire), true);
      alertsList.prepend(row);
    }
  }
  refreshAlertRows();
}

function updateDefaultsSub() {
  const skipped = inputDate.value && DEFAULT_ALERT_DAYS.filter((d) => defaultAlertDate(inputDate.value, d) <= new Date());
  if (skipped && skipped.length === DEFAULT_ALERT_DAYS.length) {
    defaultsSub.textContent = "Las dos ya pasaron para esta fecha";
  } else if (skipped && skipped.length) {
    const left = DEFAULT_ALERT_DAYS.filter((d) => !skipped.includes(d));
    defaultsSub.textContent = `${left.map((d) => (d === 1 ? "1 día antes" : `${d} días antes`)).join(" y ")}, a las ${DEFAULT_ALERT_TIME}`;
  } else {
    defaultsSub.textContent = `3 días antes y 1 día antes, a las ${DEFAULT_ALERT_TIME}`;
  }
}

function makeAlertRow(date = "", time = "", isDefault = false) {
  const node = alertRowTemplate.content.firstElementChild.cloneNode(true);
  if (isDefault) node.classList.add("def");
  const dateEl = node.querySelector(".alert-date");
  const timeEl = node.querySelector(".alert-time");
  dateEl.value = date;
  timeEl.value = time;
  const changed = () => {
    // Edited by hand: it's no longer one of the defaults.
    node.classList.remove("def");
    inputDefaults.checked = alertsList.querySelector(".alert-row.def") !== null;
    refreshAlertRows();
  };
  dateEl.addEventListener("input", changed);
  timeEl.addEventListener("input", changed);
  node.querySelector(".alert-remove").addEventListener("click", () => {
    node.remove();
    inputDefaults.checked = alertsList.querySelector(".alert-row.def") !== null;
    refreshAlertRows();
  });
  return node;
}

function addAlertRow(date = "", time = "", isDefault = false) {
  alertsList.appendChild(makeAlertRow(date, time, isDefault));
}

/** Tag on each alert row ("1 DÍA ANTES · YA PASÓ") and the defaults' subtitle. */
function refreshAlertRows() {
  const now = new Date();
  for (const row of alertsList.querySelectorAll(".alert-row")) {
    const date = row.querySelector(".alert-date").value;
    const time = row.querySelector(".alert-time").value;
    const fire = date && time ? new Date(`${date}T${time}:00`) : null;
    const past = fire && fire <= now;
    row.classList.toggle("past", Boolean(past));
    row.querySelector(".alert-auto-label").textContent =
      alertLabel(inputDate.value, inputTime.value, fire) + (past ? " · ya pasó" : "");
  }
  updateDefaultsSub();
}

function collectAlerts() {
  const alerts = [];
  for (const row of alertsList.querySelectorAll(".alert-row")) {
    const date = row.querySelector(".alert-date").value;
    const time = row.querySelector(".alert-time").value;
    if (!date || !time) continue;
    const fire = new Date(`${date}T${time}:00`);
    alerts.push({ label: alertLabel(inputDate.value, inputTime.value, fire), fireAt: fire.toISOString() });
  }
  return alerts;
}

// ---------- save / done / delete ----------

async function saveReminder() {
  const title = inputTitle.value.trim();
  const date = inputDate.value;
  const time = inputTime.value;

  if (!title) {
    formError.textContent = "Escribe un título para guardarlo.";
    inputTitle.focus();
    return;
  }
  if (!date || !time) {
    formError.textContent = "Elige la fecha y la hora.";
    return;
  }

  const wasEditing = Boolean(editingId);
  const url = editingId ? `${API}/${editingId}` : API;
  const { ok, why } = await tryFetch(url, {
    method: editingId ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, date, time, alerts: collectAlerts() }),
  });

  if (!ok) {
    formError.textContent = `No se ha guardado porque ${why}. Lo que has escrito sigue aquí: pulsa Guardar otra vez.`;
    return;
  }

  closeFormSheet();
  selectedDate = date;
  const d = parseDate(date);
  calendarCursor = new Date(d.getFullYear(), d.getMonth(), 1);
  await loadReminders();
  renderActive();
  showToast(`${wasEditing ? "Cambios guardados" : "Guardado"}: ${title} · ${formatShort(date, time)}`);
}

async function setCompleted(id, completed) {
  return tryFetch(`${API}/${id}/${completed ? "complete" : "reopen"}`, { method: "POST" });
}

/** Tick on a card or the sheet's button: done ↔ pending, with Deshacer. */
async function toggleDone(reminder) {
  const toDone = !isDone(reminder);
  const { ok, why } = await setCompleted(reminder.id, toDone);
  if (!ok) return showProblem("No se ha cambiado", why);
  await loadReminders();
  renderActive();
  showToast(`${toDone ? "Hecho" : "Pendiente otra vez"}: ${reminder.title}`, async () => {
    const undone = await setCompleted(reminder.id, !toDone);
    if (!undone.ok) return showProblem("No se ha deshecho", undone.why);
    await loadReminders();
    renderActive();
  });
}

async function toggleEditingCompleted() {
  if (!editingReminder) return;
  const reminder = editingReminder;
  closeFormSheet();
  await toggleDone(reminder);
}

/** Deletes at once; Deshacer puts it back (same title, date, time, alerts, state). */
async function deleteReminder() {
  if (!editingReminder) return;
  const reminder = editingReminder;
  const { ok, why } = await tryFetch(`${API}/${reminder.id}`, { method: "DELETE" });
  if (!ok) {
    formError.textContent = `No se ha eliminado porque ${why}.`;
    return;
  }
  closeFormSheet();
  await loadReminders();
  renderActive();
  showToast(`Eliminado: ${reminder.title}`, async () => {
    const back = await tryFetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: reminder.title,
        date: reminder.date,
        time: reminder.time,
        alerts: reminder.alerts.map((a) => ({ label: a.label, fireAt: a.fireAt })),
      }),
    });
    if (!back.ok) return showProblem("No se ha recuperado", back.why);
    if (isDone(reminder)) {
      const created = await back.res.json();
      await setCompleted(created.id, true);
    }
    await loadReminders();
    renderActive();
  });
}

// ---------- session ----------

class LoginRequired extends Error {}

// Every API call goes through here: a 401 means the session ended, so the
// login screen takes over.
async function apiFetch(url, options = {}) {
  const res = await fetch(url, { credentials: "same-origin", ...options });
  if (res.status === 401) {
    showLogin();
    throw new LoginRequired();
  }
  return res;
}

/** Why a request failed, to finish a sentence: "No se ha guardado porque…". Status 0 = no answer. */
function whyFailed(status) {
  if (status === 0) return navigator.onLine ? "el servidor no responde" : "no hay conexión a internet";
  if (status === 502 || status === 503 || status === 504) return "el servidor no responde";
  if (status === 404) return "ese recordatorio ya no existe";
  if (status === 400) return "el servidor no acepta esos datos";
  return `el servidor ha fallado (error ${status})`;
}

/** apiFetch for actions: never throws on a lost connection, and says why it failed. */
async function tryFetch(url, options) {
  try {
    const res = await apiFetch(url, options);
    return { ok: res.ok, res, why: res.ok ? "" : whyFailed(res.status) };
  } catch (err) {
    if (err instanceof LoginRequired) throw err;
    return { ok: false, res: null, why: whyFailed(0) };
  }
}

function showProblem(what, why) {
  showToast(`${what} porque ${why}.`, null, 5000);
}

function showLogin() {
  hideAllViews();
  closeDaySheet();
  closeAccountSheet();
  currentUser = null;
  allReminders = [];
  bottomNav.classList.add("hidden");
  viewLogin.classList.remove("hidden");
  loginPassword.value = "";
  loginError.classList.add("hidden");
}

async function loadSession() {
  const res = await apiFetch(`${AUTH_API}/me`);
  if (!res.ok) throw Object.assign(new Error(`session check failed (${res.status})`), { status: res.status });
  const data = await res.json();
  currentUser = data.user;
}

async function handleLogin(event) {
  event.preventDefault();
  btnLogin.disabled = true;
  loginError.classList.add("hidden");
  try {
    const res = await fetch(`${AUTH_API}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: loginUsername.value.trim(), password: loginPassword.value }),
    });
    if (!res.ok) {
      loginError.textContent =
        res.status === 429 ? "DEMASIADOS INTENTOS. PRUEBA EN UNOS MINUTOS."
        : res.status === 401 ? "USUARIO O CONTRASEÑA INCORRECTOS."
        : `NO SE PUDO ENTRAR PORQUE ${whyFailed(res.status)}.`.toUpperCase();
      loginError.classList.remove("hidden");
      return;
    }
    loginPassword.value = "";
    await loadSession();
    await loadReminders();
    showCalendar();
  } catch (err) {
    if (!(err instanceof LoginRequired)) {
      loginError.textContent = `NO SE PUDO ENTRAR PORQUE ${whyFailed(err.status ?? 0)}.`.toUpperCase();
      loginError.classList.remove("hidden");
    }
  } finally {
    btnLogin.disabled = false;
  }
}

function showSignup() {
  hideAllViews();
  viewSignup.classList.remove("hidden");
  signupForm.reset();
  signupError.classList.add("hidden");
}

function showSignupError(text) {
  signupError.textContent = text;
  signupError.classList.remove("hidden");
}

async function handleSignup(event) {
  event.preventDefault();
  signupError.classList.add("hidden");
  const username = signupUsername.value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(username)) {
    return showSignupError("USUARIO: 2 A 32 CARACTERES, MINÚSCULAS, NÚMEROS, PUNTO, GUION O GUION BAJO.");
  }
  if (signupPassword.value.length < 4) return showSignupError("LA CONTRASEÑA NECESITA AL MENOS 4 CARACTERES.");
  if (signupPassword.value !== signupPassword2.value) return showSignupError("LAS CONTRASEÑAS NO COINCIDEN.");

  btnSignup.disabled = true;
  try {
    const res = await fetch(`${AUTH_API}/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: signupPassword.value, displayName: signupName.value.trim() }),
    });
    if (res.status === 201) {
      signupForm.reset();
      await loadSession();
      await loadReminders();
      showCalendar();
      showToast("CUENTA CREADA");
      return;
    }
    showSignupError(
      res.status === 409 ? "ESE USUARIO YA EXISTE. ELIGE OTRO."
      : res.status === 429 ? "DEMASIADAS CUENTAS CREADAS. PRUEBA MÁS TARDE."
      : res.status === 400 ? "NO SE PUDO CREAR. REVISA LOS DATOS."
      : `NO SE PUDO CREAR PORQUE ${whyFailed(res.status)}.`.toUpperCase()
    );
  } catch (err) {
    if (!(err instanceof LoginRequired)) showSignupError(`NO SE PUDO CREAR PORQUE ${whyFailed(err.status ?? 0)}.`.toUpperCase());
  } finally {
    btnSignup.disabled = false;
  }
}

async function handleLogout() {
  try {
    const endpoint = (await currentSubscription().catch(() => null))?.endpoint;
    if (endpoint) await pushCall("forget", { endpoint }).catch(() => {}); // no more of this account's alerts here
    await fetch(`${AUTH_API}/logout`, { method: "POST" });
  } finally {
    showLogin();
  }
}

// ---------- iPhone notifications ----------
// The switch says where alerts go: this iPhone, or Telegram. /iphone and
// /telegram in the bot do the same.

const pushSwitch = document.getElementById("push-switch");
const pushSub = document.getElementById("push-sub");
const PUSH_ABLE = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let pushKey = null;

async function pushCall(action, body) {
  const res = await apiFetch(`/api/push/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(new Error(`push ${action} failed (${res.status})`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

async function currentSubscription() {
  if (!PUSH_ABLE) return null;
  return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
}

function showPush(state) {
  const blocked = PUSH_ABLE && Notification.permission === "denied";
  pushKey = state?.key ?? pushKey;
  const on = Boolean(state?.on) && !blocked;
  pushSwitch.setAttribute("aria-checked", String(on));
  pushSwitch.disabled = !PUSH_ABLE || blocked || !pushKey;
  pushSub.textContent = !PUSH_ABLE
    ? "Abre la app desde su icono en la pantalla de inicio"
    : blocked
      ? "Bloqueados en los ajustes del iPhone"
      : !state
        ? "No se pudo comprobar. Cierra y vuelve a abrir"
        : on
          ? "Llegan aunque la app esté cerrada"
          : "Ahora llegan por Telegram";
}

async function refreshPush() {
  try {
    showPush(await pushCall("state", { endpoint: (await currentSubscription())?.endpoint }));
  } catch (err) {
    if (err instanceof LoginRequired) throw err;
    showPush(null);
  }
}

function pushKeyBytes() {
  const text = pushKey.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(text.padEnd(Math.ceil(text.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
}

async function togglePush() {
  const turnOn = pushSwitch.getAttribute("aria-checked") !== "true";
  try {
    // First of all: iOS only asks for permission straight after a tap.
    if (turnOn && (await Notification.requestPermission()) !== "granted") return showPush({ on: false });
    pushSwitch.disabled = true;
    if (!turnOn) {
      return showPush(await pushCall("off", {}));
    }
    const { pushManager } = await navigator.serviceWorker.ready;
    await (await pushManager.getSubscription())?.unsubscribe(); // a fresh address: an old one may be dead
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes() });
    showPush(await pushCall("on", { sub: sub.toJSON() }));
  } catch (err) {
    if (err instanceof LoginRequired) throw err;
    // No status and not a lost connection: iOS itself refused.
    const lost = err.status !== undefined || err instanceof TypeError;
    showProblem("No se han cambiado los avisos", lost ? whyFailed(err.status ?? 0) : "el iPhone no los ha activado");
    await refreshPush();
  }
}

/** Opened from a notification: straight to that reminder. */
async function openFromAlert(url) {
  const id = Number(new URL(url, location.origin).searchParams.get("r"));
  if (!id || !currentUser) return;
  await loadReminders();
  const reminder = allReminders.find((r) => r.id === id);
  if (reminder) openForm(reminder);
}

// ---------- light or dark (theme.js) ----------

const themeButtons = document.querySelectorAll("[data-theme-choice]");

function showTheme() {
  for (const b of themeButtons) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === window.kageTheme.get()));
}
for (const b of themeButtons) {
  b.addEventListener("click", () => {
    window.kageTheme.set(b.dataset.themeChoice);
    showTheme();
  });
}
showTheme();

// ---------- account sheet (appearance, alerts, logout) ----------

function openAccountSheet() {
  accountSheetTitle.textContent = `SESIÓN: ${currentUser.displayName}`.toUpperCase();
  accountSheetBackdrop.classList.remove("hidden");
  accountSheet.classList.remove("hidden");
  refreshPush();
}

function closeAccountSheet() {
  accountSheetBackdrop.classList.add("hidden");
  accountSheet.classList.add("hidden");
}

// ---------- data ----------

// Set when the last load failed, so an empty list says why instead of "no hay".
let loadProblem = "";

async function loadReminders() {
  const { ok, res, why } = await tryFetch(API);
  if (ok) allReminders = await res.json();
  loadProblem = ok ? "" : `No se pueden ver tus recordatorios porque ${why}. Siguen guardados: vuelve a abrir la app en un momento.`;
}

// ---------- wiring ----------

tabCalendar.addEventListener("click", showCalendar);
tabList.addEventListener("click", showList);
btnNew.addEventListener("click", () => openForm(null, activeTab === "calendar" ? selectedDate : todayStr()));
btnBack.addEventListener("click", closeFormSheet);
formBackdrop.addEventListener("click", closeFormSheet);
btnAddAlert.addEventListener("click", () => {
  addAlertRow(inputDate.value, inputTime.value || NEW_REMINDER_TIME, false);
  refreshAlertRows();
});
inputDefaults.addEventListener("change", () => applyDefaults(inputDefaults.checked));
inputDate.addEventListener("input", handleMainDateTimeChange);
inputTime.addEventListener("input", handleMainDateTimeChange);
btnSave.addEventListener("click", saveReminder);
btnDelete.addEventListener("click", deleteReminder);
btnComplete.addEventListener("click", toggleEditingCompleted);
toastUndo.addEventListener("click", () => {
  const fn = toastUndoFn;
  hideToast();
  if (fn) fn();
});

calPrev.addEventListener("click", () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1);
  renderCalendar();
});
calNext.addEventListener("click", () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1);
  renderCalendar();
});
calTodayBtn.addEventListener("click", () => {
  calendarCursor = new Date();
  selectedDate = todayStr();
  renderCalendar();
});
calMonthLabel.addEventListener("click", openMonthSheet);
msheetPrevYear.addEventListener("click", () => {
  monthSheetYear--;
  renderMonthSheet();
});
msheetNextYear.addEventListener("click", () => {
  monthSheetYear++;
  renderMonthSheet();
});
monthSheetClose.addEventListener("click", closeMonthSheet);
monthSheetBackdrop.addEventListener("click", closeMonthSheet);

subtabUpcoming.addEventListener("click", () => setListSubTab("upcoming"));
subtabPast.addEventListener("click", () => setListSubTab("past"));
btnToggleArchived.addEventListener("click", () => {
  showArchived = !showArchived;
  updateArchiveToggleState();
  showToast(showArchived ? "Mostrando archivados" : "Ocultando archivados");
  renderList();
});

loginForm.addEventListener("submit", handleLogin);
signupForm.addEventListener("submit", handleSignup);
document.getElementById("btn-show-signup").addEventListener("click", showSignup);
document.getElementById("btn-show-login").addEventListener("click", showLogin);
btnAccount.addEventListener("click", openAccountSheet);
btnToggleDone.addEventListener("click", toggleDoneInCalendar);
accountSheetClose.addEventListener("click", closeAccountSheet);
accountSheetBackdrop.addEventListener("click", closeAccountSheet);
btnLogout.addEventListener("click", handleLogout);
pushSwitch.addEventListener("click", togglePush);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!formSheet.classList.contains("hidden")) closeFormSheet();
  else if (!monthSheet.classList.contains("hidden")) closeMonthSheet();
  else if (!accountSheet.classList.contains("hidden")) closeAccountSheet();
});

(async function init() {
  try {
    await loadSession();
    await loadReminders();
    showCalendar();
    const asked = location.search;
    if (asked) {
      history.replaceState(null, "", "/");
      await openFromAlert(`/${asked}`);
    }
  } catch (err) {
    if (!(err instanceof LoginRequired)) {
      console.error(err);
      showLogin();
      loginError.textContent = `NO SE PUEDE ENTRAR PORQUE ${whyFailed(err.status ?? 0)}.`.toUpperCase();
      loginError.classList.remove("hidden");
    }
  }
})();

// A session that ends mid-action shows the login screen; nothing else to report.
window.addEventListener("unhandledrejection", (event) => {
  if (event.reason instanceof LoginRequired) event.preventDefault();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (typeof event.data?.open === "string") openFromAlert(event.data.open);
  });
}
