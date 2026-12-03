function updateDateTime() {
    const now = new Date();
    const display = document.getElementById("datetime");

    if (display) {
        display.textContent = now.toLocaleString("en-MY", {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });
    }
}

updateDateTime();
setInterval(updateDateTime, 1000);

const AUTH_STORAGE_KEY = "keshie_session_v1";
const KESHIE_AUDIT_ROLES = ["administrator", "document controller", "hod", "ceo"];

const departmentPrefixes = {
    Finance: "FIN",
    Engineering: "ENG",
    QS: "QS",
    Administration: "ADM",
    "Human Resources": "HR"
};

let records = [];
let correspondenceList = [];
let usersList = [];
let keshieAuditLogs = [];
let appSettings = {
    orgName: "KACC Construction Sdn. Bhd.",
    profileName: "Document Controller",
    theme: "lavender"
};

let selectedDepartment = "";
let currentPage = "dashboard";
let editingRecordId = null;
let selectedDetailsId = null;
let pendingDeleteId = null;
let currentExistingFile = "";
let removeExistingFile = false;

function formatDisplayFileName(fileName) {
    if (!fileName) return "";
    return fileName.replace(/^\d+-/, "");
}

function getCurrentSession() {
    try {
        return JSON.parse(sessionStorage.getItem(AUTH_STORAGE_KEY) || "null");
    } catch (error) {
        return null;
    }
}

function getAuthHeaders(extra = {}) {
    const headers = { ...extra };
    const session = getCurrentSession();
    if (session) {
        headers["x-user-id"] = session.staffId || "";
        headers["x-user-name"] = session.name || "";
        headers["x-user-role"] = session.role || "";
        headers["x-user-department"] = session.department || "";
    }
    return headers;
}

function canViewKeshieAudit(user) {
    if (!user || !user.role) return false;
    return KESHIE_AUDIT_ROLES.includes(String(user.role).trim().toLowerCase());
}

async function apiRequest(url, options = {}) {
    const mergedHeaders = getAuthHeaders({
        "Content-Type": "application/json",
        ...(options.headers || {})
    });
    const response = await fetch(url, {
        ...options,
        headers: mergedHeaders
    });
    const data = await response.json();
    if (!response.ok) {
        throw new Error(data.error || "Database request failed.");
    }
    return data;
}

async function syncAllFromMySQL() {
    try {
        const [dbRecords, dbCorr, dbUsers, dbSettings] = await Promise.all([
            apiRequest("/api/records"),
            apiRequest("/api/correspondence"),
            apiRequest("/api/users"),
            apiRequest("/api/settings")
        ]);

        records = dbRecords;
        correspondenceList = dbCorr;
        usersList = dbUsers;
        appSettings = { ...appSettings, ...dbSettings, theme: "lavender" };

        const session = getCurrentSession();
        if (session && session.name) {
            appSettings.profileName = session.name;
        }

        applySettings();
        syncKeshieRoleAccess();
        renderAll();
    } catch (error) {
        console.error("MySQL sync error:", error);
    }
}

const pageTitles = {
    dashboard: ["Dashboard", "Welcome to KESHIE Records Management System"],
    records: ["Records Repository", "Manage and retrieve departmental records"],
    search: ["Search Records", "Search and retrieve registered records"],
    department: ["Departmental Records", "View records by department"],
    correspondence: ["Correspondence", "Manage incoming and outgoing correspondence"],
    users: ["User Management", "Manage system users and access permissions"],
    settings: ["Settings", "Configure KESHIE system preferences"],
    retention: ["Retention & Disposition", "Track legal retention timers and dispose overdue records"],
    audit: ["Security & Audit Log", "Restricted activity log for Document Controller, HOD, and CEO"]
};

const pageSections = document.querySelectorAll(".page-section");
const navigationLinks = document.querySelectorAll(".nav-link");

const pageTitle = document.getElementById("pageTitle");
const pageSubtitle = document.getElementById("pageSubtitle");
const departmentDropdown = document.getElementById("departmentDropdown");

const dashboardTable = document.getElementById("dashboardTable");
const recordsTable = document.getElementById("recordsTable");
const searchTable = document.getElementById("searchTable");
const departmentTable = document.getElementById("departmentTable");
const recycleTable = document.getElementById("recycleTable");

const recordsSearch = document.getElementById("recordsSearch");
const recordSearch = document.getElementById("recordSearch");
const departmentFilter = document.getElementById("departmentFilter");
const formatFilter = document.getElementById("formatFilter");
const statusFilter = document.getElementById("statusFilter");

const recordModal = document.getElementById("recordModal");
const detailsModal = document.getElementById("detailsModal");
const deleteModal = document.getElementById("deleteModal");
const corrModal = document.getElementById("correspondenceModal");
const userModal = document.getElementById("userModal");

const recordForm = document.getElementById("recordForm");
const recordModalTitle = document.getElementById("recordModalTitle");

const recordId = document.getElementById("recordId");
const recordTitle = document.getElementById("recordTitle");
const recordDepartment = document.getElementById("recordDepartment");
const classificationCode = document.getElementById("classificationCode");
const recordSubSeries = document.getElementById("recordSubSeries");
const recordSecurityGrading = document.getElementById("recordSecurityGrading");
const recordLegalHold = document.getElementById("recordLegalHold");
const registrationDate = document.getElementById("registrationDate");
const recordFormat = document.getElementById("recordFormat");
const recordStatus = document.getElementById("recordStatus");
const storageLocation = document.getElementById("storageLocation");
const recordDescription = document.getElementById("recordDescription");
const recordFile = document.getElementById("recordFile");
const currentFile = document.getElementById("currentFile");
const saveButton = document.getElementById("saveRecord");

function syncKeshieRoleAccess() {
    const allowed = canViewKeshieAudit(getCurrentSession());
    const navAuditItem = document.getElementById("navAuditItem");
    const runBtn = document.getElementById("runRetentionBtn");

    if (navAuditItem) {
        navAuditItem.style.display = allowed ? "" : "none";
    }
    if (runBtn) {
        runBtn.style.display = allowed ? "" : "none";
    }
    if (!allowed && currentPage === "audit") {
        showPage("dashboard");
    }
}

function showPage(page) {
    if (page === "audit" && !canViewKeshieAudit(getCurrentSession())) {
        alert("Access denied: Security Audit Log is restricted to Document Controller, HOD, CEO, and Administrator.");
        return;
    }

    currentPage = page;

    pageSections.forEach(function (section) {
        section.classList.remove("active");
        section.style.display = "";
    });

    const selectedPage = document.getElementById(page + "Page");
    if (selectedPage) {
        selectedPage.classList.add("active");
        selectedPage.style.display = "block";
    }

    navigationLinks.forEach(function (link) {
        link.classList.remove("active");
    });

    const activeLink = document.querySelector('[data-page="' + page + '"]');
    if (activeLink) {
        activeLink.classList.add("active");
    }

    if (pageTitles[page]) {
        pageTitle.textContent = pageTitles[page][0];
        pageSubtitle.textContent = pageTitles[page][1];
    }

    renderAll();

    if (page === "audit") {
        fetchKeshieAuditLogs();
    }
}

navigationLinks.forEach(function (link) {
    link.addEventListener("click", function (event) {
        event.preventDefault();
        const page = this.dataset.page;
        if (page) {
            showPage(page);
        }
    });
});

departmentDropdown.addEventListener("click", function () {
    this.parentElement.classList.toggle("open");
});

document.querySelectorAll("[data-department]").forEach(function (link) {
    link.addEventListener("click", function (event) {
        event.preventDefault();
        selectedDepartment = this.dataset.department;

        navigationLinks.forEach(function (item) {
            item.classList.remove("active");
        });
        this.classList.add("active");

        document.getElementById("departmentTitle").textContent = selectedDepartment + " Records";

        pageSections.forEach(function (section) {
            section.classList.remove("active");
            section.style.display = "";
        });
        const deptPage = document.getElementById("departmentPage");
        deptPage.classList.add("active");
        deptPage.style.display = "block";

        currentPage = "department";
        pageTitle.textContent = selectedDepartment;
        pageSubtitle.textContent = "Departmental Records";

        renderDepartmentRecords();
    });
});

function createCell(value) {
    const cell = document.createElement("td");
    cell.textContent = value || "—";
    return cell;
}

function createBadgeCell(text, extraClass) {
    const cell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "record-badge " + (extraClass || text.toLowerCase());
    badge.textContent = text;
    cell.appendChild(badge);
    return cell;
}

function createActionButton(label, action, id, extraClass) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = "action-btn " + (extraClass || "");
    button.dataset.action = action;
    button.dataset.id = id;
    return button;
}

function createActionCell(record) {
    const cell = document.createElement("td");
    const group = document.createElement("div");
    group.className = "action-group";

    group.appendChild(createActionButton("View", "view", record.id));
    group.appendChild(createActionButton("Edit", "edit", record.id, "edit"));

    if (record.fileName) {
        group.appendChild(createActionButton("Download", "download", record.id, "download"));
    }

    group.appendChild(createActionButton("Delete", "delete", record.id, "delete"));
    cell.appendChild(group);
    return cell;
}

function createRecordRow(record, includeClassification, includeFormat) {
    const row = document.createElement("tr");

    row.appendChild(createCell(record.id));
    row.appendChild(createCell(record.title));
    row.appendChild(createCell(record.department));

    if (includeClassification) {
        row.appendChild(createCell(record.classification));
    }

    if (includeFormat) {
        row.appendChild(createCell(record.format));
    }

    row.appendChild(createCell(record.date));
    row.appendChild(createBadgeCell(record.status));
    row.appendChild(createActionCell(record));

    return row;
}

function createEmptyRow(table, message, columnCount) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = columnCount;
    cell.textContent = message;
    cell.className = "empty-message";
    row.appendChild(cell);
    table.appendChild(row);
}

function getActiveRecords() {
    return records.filter(function (record) {
        return !record.deleted;
    });
}

function getDeletedRecords() {
    return records.filter(function (record) {
        return record.deleted;
    });
}

function renderDashboardRecords() {
    dashboardTable.innerHTML = "";

    const allActive = getActiveRecords();
    const totalRecordsDisplay = document.getElementById("totalRecords");
    if (totalRecordsDisplay) {
        totalRecordsDisplay.textContent = allActive.length;
    }

    const recentRecords = allActive.slice().reverse().slice(0, 8);

    if (recentRecords.length === 0) {
        createEmptyRow(dashboardTable, "No records registered yet.", 6);
        return;
    }

    recentRecords.forEach(function (record) {
        dashboardTable.appendChild(createRecordRow(record, false, false));
    });
}

function renderRecordsPage() {
    const activeRecords = getActiveRecords();

    const searchValue = recordsSearch.value.trim().toLowerCase();
    const departmentValue = departmentFilter.value;
    const formatValue = formatFilter.value;
    const statusValue = statusFilter.value;

    const filteredRecords = activeRecords.filter(function (record) {
        const matchesSearch = [
            record.id,
            record.title,
            record.department,
            record.classification,
            record.subSeries,
            record.securityGrading,
            record.description,
            record.location
        ].join(" ").toLowerCase().includes(searchValue);

        const matchesDepartment = !departmentValue || record.department === departmentValue;
        const matchesFormat = !formatValue || record.format === formatValue;
        const matchesStatus = !statusValue || record.status === statusValue;

        return matchesSearch && matchesDepartment && matchesFormat && matchesStatus;
    });

    recordsTable.innerHTML = "";

    if (filteredRecords.length === 0) {
        createEmptyRow(recordsTable, "No matching records found.", 8);
    } else {
        filteredRecords.forEach(function (record) {
            recordsTable.appendChild(createRecordRow(record, true, true));
        });
    }

    document.getElementById("recordsResultCount").textContent =
        filteredRecords.length + " of " + activeRecords.length + " records";

    document.getElementById("activeRecordCount").textContent = activeRecords.length;

    document.getElementById("electronicRecordCount").textContent =
        activeRecords.filter(function (record) {
            return record.format === "Electronic" || record.format === "Both";
        }).length;

    document.getElementById("physicalRecordCount").textContent =
        activeRecords.filter(function (record) {
            return record.format === "Physical" || record.format === "Both";
        }).length;

    document.getElementById("deletedRecordCount").textContent =
        getDeletedRecords().length;
}

function renderSearchRecords() {
    searchTable.innerHTML = "";

    const searchValue = recordSearch.value.trim().toLowerCase();

    const filteredRecords = getActiveRecords().filter(function (record) {
        return [
            record.id,
            record.title,
            record.department,
            record.classification,
            record.subSeries,
            record.securityGrading,
            record.description
        ].join(" ").toLowerCase().includes(searchValue);
    });

    if (filteredRecords.length === 0) {
        createEmptyRow(searchTable, "No matching records found.", 6);
        return;
    }

    filteredRecords.forEach(function (record) {
        const row = document.createElement("tr");
        row.appendChild(createCell(record.id));
        row.appendChild(createCell(record.title));
        row.appendChild(createCell(record.department));
        row.appendChild(createCell(record.classification));
        row.appendChild(createCell(record.date));
        row.appendChild(createActionCell(record));
        searchTable.appendChild(row);
    });
}

function renderDepartmentRecords() {
    departmentTable.innerHTML = "";

    const targetDept = String(selectedDepartment || "").trim().toLowerCase();
    const filteredRecords = getActiveRecords().filter(function (record) {
        return String(record.department || "").trim().toLowerCase() === targetDept;
    });

    if (filteredRecords.length === 0) {
        createEmptyRow(departmentTable, "No records registered under this department yet.", 7);
        return;
    }

    filteredRecords.forEach(function (record) {
        const row = document.createElement("tr");
        row.appendChild(createCell(record.id));
        row.appendChild(createCell(record.title));
        row.appendChild(createCell(record.classification));
        row.appendChild(createCell(record.format));
        row.appendChild(createCell(record.date));
        row.appendChild(createBadgeCell(record.status));
        row.appendChild(createActionCell(record));
        departmentTable.appendChild(row);
    });
}

function renderRecycleBin() {
    recycleTable.innerHTML = "";

    const deletedRecords = getDeletedRecords();

    if (deletedRecords.length === 0) {
        createEmptyRow(recycleTable, "The Recycle Bin is empty.", 4);
        return;
    }

    deletedRecords.forEach(function (record) {
        const row = document.createElement("tr");
        row.appendChild(createCell(record.id));
        row.appendChild(createCell(record.title));
        row.appendChild(createCell(record.department));

        const actionCell = document.createElement("td");
        const group = document.createElement("div");
        group.className = "action-group";
        group.appendChild(createActionButton("Restore", "restore", record.id, "restore"));
        group.appendChild(createActionButton("Permanent Delete", "purge", record.id, "delete"));
        actionCell.appendChild(group);
        row.appendChild(actionCell);

        recycleTable.appendChild(row);
    });
}

function renderCorrespondence() {
    const tbody = document.getElementById("correspondenceTable");
    if (!tbody) return;

    const search = (document.getElementById("corrSearch")?.value || "").trim().toLowerCase();
    const typeVal = document.getElementById("corrTypeFilter")?.value || "";
    const deptVal = document.getElementById("corrDeptFilter")?.value || "";
    const statusVal = document.getElementById("corrStatusFilter")?.value || "";

    const filtered = correspondenceList.filter(function (item) {
        const matchesText = [item.refNo, item.subject, item.party, item.department]
            .join(" ").toLowerCase().includes(search);
        const matchesType = !typeVal || item.type === typeVal;
        const matchesDept = !deptVal || item.department === deptVal;
        const matchesStatus = !statusVal || item.status === statusVal;
        return matchesText && matchesType && matchesDept && matchesStatus;
    });

    tbody.innerHTML = "";

    if (filtered.length === 0) {
        createEmptyRow(tbody, "No correspondence records found.", 8);
    } else {
        filtered.forEach(function (item) {
            const row = document.createElement("tr");
            row.appendChild(createCell(item.refNo));
            row.appendChild(createCell(item.subject));
            row.appendChild(createBadgeCell(item.type));
            row.appendChild(createCell(item.party));
            row.appendChild(createCell(item.department));
            row.appendChild(createCell(item.date));
            row.appendChild(createBadgeCell(item.status));

            const actionCell = document.createElement("td");
            const group = document.createElement("div");
            group.className = "action-group";

            const nextBtn = document.createElement("button");
            nextBtn.type = "button";
            nextBtn.className = "action-btn edit";
            nextBtn.textContent = "Cycle Status";
            nextBtn.dataset.corrAction = "cycle";
            nextBtn.dataset.id = item.id;

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "action-btn delete";
            delBtn.textContent = "Delete";
            delBtn.dataset.corrAction = "delete";
            delBtn.dataset.id = item.id;

            group.appendChild(nextBtn);
            group.appendChild(delBtn);
            actionCell.appendChild(group);
            row.appendChild(actionCell);

            tbody.appendChild(row);
        });
    }

    const incomingTotal = correspondenceList.filter(i => i.type === "Incoming").length;
    const outgoingTotal = correspondenceList.filter(i => i.type === "Outgoing").length;
    const pendingTotal = correspondenceList.filter(i => i.status === "Pending").length;

    const setEl = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setEl("corrTotalCount", correspondenceList.length);
    setEl("corrIncomingCount", incomingTotal);
    setEl("corrOutgoingCount", outgoingTotal);
    setEl("corrPendingCount", pendingTotal);
    setEl("incomingCount", incomingTotal);
    setEl("outgoingCount", outgoingTotal);
}

function renderUsers() {
    const tbody = document.getElementById("usersTable");
    if (!tbody) return;

    tbody.innerHTML = "";

    if (usersList.length === 0) {
        createEmptyRow(tbody, "No users registered.", 7);
        return;
    }

    usersList.forEach(function (user) {
        const row = document.createElement("tr");
        row.appendChild(createCell(user.staffId));
        row.appendChild(createCell(user.name));
        row.appendChild(createCell(user.email));
        row.appendChild(createCell(user.department));
        row.appendChild(createCell(user.role));
        row.appendChild(createBadgeCell(user.status));

        const actionCell = document.createElement("td");
        const group = document.createElement("div");
        group.className = "action-group";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "action-btn " + (user.status === "Active" ? "edit" : "restore");
        toggleBtn.textContent = user.status === "Active" ? "Suspend" : "Activate";
        toggleBtn.dataset.userAction = "toggle";
        toggleBtn.dataset.id = user.staffId;

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "action-btn delete";
        delBtn.textContent = "Remove";
        delBtn.dataset.userAction = "delete";
        delBtn.dataset.id = user.staffId;

        group.appendChild(toggleBtn);
        group.appendChild(delBtn);
        actionCell.appendChild(group);
        row.appendChild(actionCell);

        tbody.appendChild(row);
    });
}

function escapeKeshieHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function escapeKeshieAttr(value) {
    return String(value ?? "").replace(/'/g, "\\'");
}

function getKeshieRetentionBadge(record) {
    if (record.legalHold) {
        return { label: "Legal Hold (Frozen)", badgeClass: "badge-warning", daysLeft: null };
    }
    if (!record.retentionDueDate) {
        return { label: "No Due Date", badgeClass: "badge-neutral", daysLeft: null };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const due = new Date(record.retentionDueDate + "T00:00:00");
    const diffDays = Math.ceil((due - today) / (1000 * 60 * 60 * 24));

    if (record.status === "Archived") {
        return { label: "Archived", badgeClass: "badge-info", daysLeft: diffDays };
    }
    if (diffDays <= 0) {
        return { label: `Overdue (${Math.abs(diffDays)}d)`, badgeClass: "badge-danger", daysLeft: diffDays };
    }
    if (diffDays <= 90) {
        return { label: `Expiring Soon (${diffDays}d)`, badgeClass: "badge-warning", daysLeft: diffDays };
    }
    return { label: `Active (${diffDays}d left)`, badgeClass: "badge-success", daysLeft: diffDays };
}

function renderKeshieRetention() {
    const summaryEl = document.getElementById("retentionSummary");
    const listEl = document.getElementById("retentionList");
    if (!summaryEl || !listEl) return;

    const activeRecords = getActiveRecords();
    const overdue = [];
    const expiringSoon = [];
    const archived = [];
    const activeSafe = [];

    activeRecords.forEach(rec => {
        const state = getKeshieRetentionBadge(rec);
        if (rec.status === "Archived") {
            archived.push({ rec, state });
        } else if (state.daysLeft !== null && state.daysLeft <= 0) {
            overdue.push({ rec, state });
        } else if (state.daysLeft !== null && state.daysLeft <= 90) {
            expiringSoon.push({ rec, state });
        } else {
            activeSafe.push({ rec, state });
        }
    });

    summaryEl.innerHTML = `
        <div class="stat-card">
            <strong>Overdue for Action</strong>
            <div>${overdue.length}</div>
        </div>
        <div class="stat-card">
            <strong>Expiring Within 90 Days</strong>
            <div>${expiringSoon.length}</div>
        </div>
        <div class="stat-card">
            <strong>Archived Records</strong>
            <div>${archived.length}</div>
        </div>
    `;

    const rows = [...overdue, ...expiringSoon, ...archived, ...activeSafe];
    if (rows.length === 0) {
        listEl.innerHTML = "<p>No records tracked for retention yet.</p>";
        return;
    }

    listEl.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Record ID</th>
                    <th>Title</th>
                    <th>Department</th>
                    <th>Uploaded By</th>
                    <th>Retention</th>
                    <th>Due Date</th>
                    <th>Policy</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${rows.map(({ rec, state }) => `
                    <tr>
                        <td>${escapeKeshieHtml(rec.id)}</td>
                        <td>${escapeKeshieHtml(rec.title)}</td>
                        <td>${escapeKeshieHtml(rec.department)}</td>
                        <td>${escapeKeshieHtml(rec.uploadedBy || "—")}</td>
                        <td>${Number(rec.retentionYears || 7)} yrs</td>
                        <td>${escapeKeshieHtml(rec.retentionDueDate || "—")}</td>
                        <td>${escapeKeshieHtml(rec.dispositionAction || "Archive")}</td>
                        <td><span class="record-badge ${state.badgeClass}">${escapeKeshieHtml(state.label)}</span></td>
                        <td>
                            <div class="action-group">
                                ${rec.status !== "Archived" && !rec.legalHold
                                    ? `<button type="button" class="action-btn edit" onclick="archiveKeshieRecord('${escapeKeshieAttr(rec.id)}')">Archive</button>`
                                    : ""}
                                ${!rec.legalHold
                                    ? `<button type="button" class="action-btn delete" onclick="disposeKeshieRecord('${escapeKeshieAttr(rec.id)}')">Dispose</button>`
                                    : `<span style="font-size:12px;color:#b45309;">Protected</span>`}
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

async function archiveKeshieRecord(recordId) {
    try {
        await apiRequest(`/api/records/${encodeURIComponent(recordId)}/archive`, {
            method: "PATCH"
        });
        await syncAllFromMySQL();
        alert("Record archived under retention schedule.");
    } catch (error) {
        alert(error.message || "Could not archive record.");
    }
}

async function disposeKeshieRecord(recordId) {
    if (!confirm(`Permanently delete record ${recordId} and its stored file? This cannot be undone.`)) {
        return;
    }

    try {
        await apiRequest(`/api/records/${encodeURIComponent(recordId)}`, {
            method: "DELETE"
        });
        await syncAllFromMySQL();
        alert("Record permanently disposed.");
    } catch (error) {
        alert(error.message || "Could not permanently delete record.");
    }
}

async function runKeshieRetentionDisposition() {
    if (!canViewKeshieAudit(getCurrentSession())) {
        alert("Only Document Controller, HOD, CEO, and Administrator can run automated disposition.");
        return;
    }
    if (!confirm("Run automated disposition on all overdue records now?")) {
        return;
    }

    try {
        const data = await apiRequest("/api/retention/process", {
            method: "POST"
        });
        alert(data.message);
        await syncAllFromMySQL();
    } catch (error) {
        alert(error.message || "Retention processing failed.");
    }
}

async function fetchKeshieAuditLogs() {
    const listEl = document.getElementById("auditList");
    if (!listEl) return;

    if (!canViewKeshieAudit(getCurrentSession())) {
        listEl.innerHTML = "<p>Access restricted to Document Controller, HOD, CEO, and Administrator.</p>";
        return;
    }

    try {
        keshieAuditLogs = await apiRequest("/api/audit-logs");
        renderKeshieAuditLogs();
    } catch (error) {
        listEl.innerHTML = `<p>${escapeKeshieHtml(error.message || "Unable to load security audit log.")}</p>`;
    }
}

function renderKeshieAuditLogs() {
    const listEl = document.getElementById("auditList");
    if (!listEl) return;

    if (!keshieAuditLogs.length) {
        listEl.innerHTML = "<p>No security or activity logs recorded yet.</p>";
        return;
    }

    listEl.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Timestamp</th>
                    <th>User</th>
                    <th>Staff ID</th>
                    <th>Role</th>
                    <th>Event</th>
                    <th>Target</th>
                    <th>Details</th>
                    <th>IP</th>
                </tr>
            </thead>
            <tbody>
                ${keshieAuditLogs.map(log => `
                    <tr>
                        <td>${escapeKeshieHtml(new Date(log.createdAt).toLocaleString("en-MY"))}</td>
                        <td>${escapeKeshieHtml(log.userName || "—")}</td>
                        <td>${escapeKeshieHtml(log.staffId || "—")}</td>
                        <td>${escapeKeshieHtml(log.userRole || "—")}</td>
                        <td><strong>${escapeKeshieHtml(log.actionType)}</strong></td>
                        <td>${escapeKeshieHtml(log.targetId || "—")}</td>
                        <td>${escapeKeshieHtml(log.details || "—")}</td>
                        <td>${escapeKeshieHtml(log.ipAddress || "—")}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderAll() {
    renderDashboardRecords();
    renderRecordsPage();
    renderSearchRecords();
    renderDepartmentRecords();
    renderRecycleBin();
    renderCorrespondence();
    renderUsers();
    renderKeshieRetention();
}

recordsSearch.addEventListener("input", renderRecordsPage);
departmentFilter.addEventListener("change", renderRecordsPage);
formatFilter.addEventListener("change", renderRecordsPage);
statusFilter.addEventListener("change", renderRecordsPage);

document.getElementById("clearFilters").addEventListener("click", function () {
    recordsSearch.value = "";
    departmentFilter.value = "";
    formatFilter.value = "";
    statusFilter.value = "";
    renderRecordsPage();
});

recordSearch.addEventListener("input", renderSearchRecords);

["corrSearch", "corrTypeFilter", "corrDeptFilter", "corrStatusFilter"].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) {
        el.addEventListener("input", renderCorrespondence);
        el.addEventListener("change", renderCorrespondence);
    }
});

document.getElementById("clearCorrFilters")?.addEventListener("click", function () {
    document.getElementById("corrSearch").value = "";
    document.getElementById("corrTypeFilter").value = "";
    document.getElementById("corrDeptFilter").value = "";
    document.getElementById("corrStatusFilter").value = "";
    renderCorrespondence();
});

document.getElementById("runRetentionBtn")?.addEventListener("click", runKeshieRetentionDisposition);
document.getElementById("refreshAuditBtn")?.addEventListener("click", fetchKeshieAuditLogs);

function openRecordForm(record) {
    recordForm.reset();

    editingRecordId = record ? record.id : null;
    currentExistingFile = record && record.fileName ? record.fileName : "";
    removeExistingFile = false;

    recordModalTitle.textContent = record ? "Edit Record" : "Register New Record";
    saveButton.textContent = record ? "Update Record" : "Save Record";

    currentFile.textContent = currentExistingFile
        ? "Current attachment: " + formatDisplayFileName(currentExistingFile)
        : "No document attached.";

    if (record) {
        recordId.value = record.id;
        recordTitle.value = record.title;
        recordDepartment.value = record.department;
        classificationCode.value = record.classification;
        if (recordSubSeries) recordSubSeries.value = record.subSeries || "General Operations";
        if (recordSecurityGrading) recordSecurityGrading.value = record.securityGrading || "Internal";
        if (recordLegalHold) recordLegalHold.checked = Boolean(record.legalHold);
        registrationDate.value = record.date;
        recordFormat.value = record.format;
        recordStatus.value = record.status || "Active";
        storageLocation.value = record.location || "";
        recordDescription.value = record.description || "";
    } else {
        recordFile.value = "";
        recordStatus.value = "Active";
        if (recordSubSeries) recordSubSeries.value = "General Operations";
        if (recordSecurityGrading) recordSecurityGrading.value = "Internal";
        if (recordLegalHold) recordLegalHold.checked = false;

        if (currentPage === "department" && selectedDepartment) {
            recordDepartment.value = selectedDepartment;
        }

        registrationDate.value = new Date().toISOString().slice(0, 10);

        if (recordDepartment.value) {
            suggestClassification();
        }
    }

    recordModal.classList.add("show");
}

function closeRecordForm() {
    recordModal.classList.remove("show");
    recordForm.reset();
    editingRecordId = null;
    currentExistingFile = "";
    removeExistingFile = false;
}

document.getElementById("openRegisterForm").addEventListener("click", function () {
    openRecordForm(null);
});
document.getElementById("openRecordsRegister").addEventListener("click", function () {
    openRecordForm(null);
});
document.getElementById("departmentRegisterButton").addEventListener("click", function () {
    openRecordForm(null);
});
document.getElementById("closeRegisterForm").addEventListener("click", closeRecordForm);
document.getElementById("cancelRegisterForm").addEventListener("click", closeRecordForm);

recordModal.addEventListener("click", function (event) {
    if (event.target === recordModal) closeRecordForm();
});

function suggestClassification() {
    const department = recordDepartment.value;
    const prefix = departmentPrefixes[department];

    if (!prefix) {
        classificationCode.value = "";
        return;
    }

    let highestNumber = 0;

    records.forEach(function (record) {
        if (record.deleted || record.id === editingRecordId) return;

        const match = (record.classification || "").match(
            new RegExp("^" + prefix + "-(\\d+)$")
        );

        if (match) {
            highestNumber = Math.max(highestNumber, Number(match[1]));
        }
    });

    classificationCode.value = prefix + "-" + String(highestNumber + 1).padStart(3, "0");
}

recordDepartment.addEventListener("change", suggestClassification);

function formatRecordId(input) {
    const value = input.trim().toUpperCase();
    if (value.startsWith("KACC-")) return value;
    return "KACC-" + value;
}

saveButton.addEventListener("click", async function () {
    const inputId = recordId.value.trim();
    const id = formatRecordId(inputId);
    const title = recordTitle.value.trim();
    const department = recordDepartment.value;
    const classification = classificationCode.value.trim().toUpperCase();
    const subSeries = recordSubSeries ? recordSubSeries.value : "General Operations";
    const securityGrading = recordSecurityGrading ? recordSecurityGrading.value : "Internal";
    const legalHold = recordLegalHold ? recordLegalHold.checked : false;
    const date = registrationDate.value;
    const format = recordFormat.value;
    const status = recordStatus.value || "Active";
    const location = storageLocation.value.trim();
    const description = recordDescription.value.trim();

    if (!inputId || !title || !department || !classification || !date || !format) {
        alert("Please complete all required fields.");
        return;
    }

    if (inputId.toUpperCase() === "KACC-") {
        alert("Please enter a valid Record ID.");
        return;
    }

    const duplicate = records.some(function (record) {
        return record.id.toUpperCase() === id && record.id !== editingRecordId;
    });

    if (duplicate) {
        alert("This Record ID already exists. Please use another ID.");
        return;
    }

    const file = recordFile.files[0];
    const allowedExtensions = /\.(pdf|doc|docx|xls|xlsx)$/i;

    if (file && !allowedExtensions.test(file.name)) {
        alert("Please upload a PDF, DOC, DOCX, XLS or XLSX file.");
        return;
    }

    if (file && file.size > 10 * 1024 * 1024) {
        alert("The maximum attachment size is 10 MB.");
        return;
    }

    saveButton.disabled = true;
    saveButton.textContent = "Uploading & Saving...";

    try {
        const formData = new FormData();
        formData.append("id", id);
        formData.append("title", title);
        formData.append("department", department);
        formData.append("classification", classification);
        formData.append("subSeries", subSeries);
        formData.append("securityGrading", securityGrading);
        formData.append("legalHold", legalHold ? "1" : "0");
        formData.append("date", date);
        formData.append("format", format);
        formData.append("location", location);
        formData.append("description", description);
        formData.append("status", status);

        if (removeExistingFile) {
            formData.append("removeFile", "true");
        }
        if (file) {
            formData.append("file", file);
        }

        const isEditing = Boolean(editingRecordId);
        const endpoint = isEditing
            ? "/api/records/" + encodeURIComponent(editingRecordId)
            : "/api/records";

        const response = await fetch(endpoint, {
            method: isEditing ? "PUT" : "POST",
            headers: getAuthHeaders(),
            body: formData
        });

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || "Failed to save record.");
        }

        closeRecordForm();
        await syncAllFromMySQL();
        alert(isEditing ? "Record updated on server & MySQL!" : "Record & file saved to server & MySQL!");
    } catch (error) {
        alert("Upload / MySQL Error: " + error.message);
    } finally {
        saveButton.disabled = false;
        saveButton.textContent = editingRecordId ? "Update Record" : "Save Record";
    }
});

function openDetails(record) {
    selectedDetailsId = record.id;

    const details = document.getElementById("recordDetails");
    details.innerHTML = "";

    const items = [
        ["Record ID", record.id],
        ["Record Title", record.title],
        ["Department", record.department],
        ["Classification Code", record.classification],
        ["Sub-Series / Activity", record.subSeries || "General Operations"],
        ["Security Grading", record.securityGrading || "Internal"],
        ["Legal Hold", record.legalHold ? "Yes (Frozen)" : "No"],
        ["Registration Date", record.date],
        ["Record Format", record.format],
        ["Storage Location", record.location],
        ["Status", record.status],
        ["Uploaded By", record.uploadedBy || "Document Controller"],
        ["Retention Period", (record.retentionYears || 7) + " years (" + (record.dispositionAction || "Archive") + ")"],
        ["Retention Due Date", record.retentionDueDate || "—"],
        ["Document Attachment", formatDisplayFileName(record.fileName) || "No attachment"],
        ["Record Description", record.description || "No description provided"],
        ["Last Updated", record.updatedAt ? new Date(record.updatedAt).toLocaleString("en-MY") : "—"]
    ];

    items.forEach(function (item) {
        const box = document.createElement("div");
        const label = document.createElement("span");
        const value = document.createElement("strong");

        box.className = "detail-item";
        if (item[0] === "Record Description") {
            box.classList.add("full-width");
        }

        label.className = "detail-label";
        label.textContent = item[0];

        value.className = "detail-value";
        value.textContent = item[1] || "—";

        box.appendChild(label);
        box.appendChild(value);
        details.appendChild(box);
    });

    detailsModal.classList.add("show");
}

function closeDetails() {
    detailsModal.classList.remove("show");
}

document.getElementById("closeDetailsModal").addEventListener("click", closeDetails);
document.getElementById("detailsCloseButton").addEventListener("click", closeDetails);
detailsModal.addEventListener("click", function (event) {
    if (event.target === detailsModal) closeDetails();
});

document.getElementById("detailsEditButton").addEventListener("click", function () {
    const record = records.find(item => item.id === selectedDetailsId);
    if (record) {
        closeDetails();
        openRecordForm(record);
    }
});

function openDeleteConfirmation(record) {
    pendingDeleteId = record.id;
    document.getElementById("deleteRecordName").textContent = record.id + " — " + record.title;
    deleteModal.classList.add("show");
}

function closeDeleteConfirmation() {
    deleteModal.classList.remove("show");
    pendingDeleteId = null;
}

document.getElementById("closeDeleteModal").addEventListener("click", closeDeleteConfirmation);
document.getElementById("cancelDelete").addEventListener("click", closeDeleteConfirmation);
deleteModal.addEventListener("click", function (event) {
    if (event.target === deleteModal) closeDeleteConfirmation();
});

document.getElementById("confirmDelete").addEventListener("click", async function () {
    if (!pendingDeleteId) return;

    try {
        await apiRequest("/api/records/" + encodeURIComponent(pendingDeleteId) + "/delete", {
            method: "PATCH"
        });
        closeDeleteConfirmation();
        await syncAllFromMySQL();
        alert("Record moved to the Recycle Bin.");
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
});

async function restoreRecord(id) {
    try {
        await apiRequest("/api/records/" + encodeURIComponent(id) + "/restore", {
            method: "PATCH"
        });
        await syncAllFromMySQL();
        alert("Record successfully restored.");
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
}

async function purgeRecord(id) {
    if (!confirm("Permanently delete " + id + " and its uploaded file? This cannot be undone.")) return;

    try {
        await apiRequest("/api/records/" + encodeURIComponent(id), {
            method: "DELETE"
        });
        await syncAllFromMySQL();
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
}

async function downloadRecord(record) {
    if (!record.fileName) {
        alert("No document is attached to this record.");
        return;
    }

    try {
        const response = await fetch("/api/records/" + encodeURIComponent(record.id) + "/download", {
            headers: getAuthHeaders()
        });
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            alert(errData.error || "Unable to download the document.");
            return;
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = formatDisplayFileName(record.fileName);
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    } catch (error) {
        alert("Unable to download the document from the server.");
    }
}

recordFile.addEventListener("change", function () {
    const file = this.files[0];
    if (!file) {
        currentFile.textContent = currentExistingFile
            ? "Existing attachment will be kept: " + formatDisplayFileName(currentExistingFile)
            : "No document attached.";
        return;
    }
    currentFile.textContent = "Selected file: " + file.name;
});

const corrForm = document.getElementById("correspondenceForm");
const closeCorrModal = () => corrModal.classList.remove("show");

document.getElementById("openCorrForm")?.addEventListener("click", function () {
    corrForm.reset();
    document.getElementById("corrDate").value = new Date().toISOString().slice(0, 10);
    corrModal.classList.add("show");
});
document.getElementById("closeCorrModal")?.addEventListener("click", closeCorrModal);
document.getElementById("cancelCorrModal")?.addEventListener("click", closeCorrModal);
corrModal?.addEventListener("click", e => { if (e.target === corrModal) closeCorrModal(); });

document.getElementById("saveCorrBtn")?.addEventListener("click", async function () {
    const refNo = document.getElementById("corrRef").value.trim();
    const subject = document.getElementById("corrSubject").value.trim();
    const type = document.getElementById("corrType").value;
    const party = document.getElementById("corrParty").value.trim();
    const department = document.getElementById("corrDepartment").value;
    const date = document.getElementById("corrDate").value;
    const status = document.getElementById("corrStatus").value;

    if (!refNo || !subject || !party || !date) {
        alert("Please complete all required correspondence fields.");
        return;
    }

    try {
        await apiRequest("/api/correspondence", {
            method: "POST",
            body: JSON.stringify({
                id: "CORR-" + Date.now(),
                refNo,
                subject,
                type,
                party,
                department,
                date,
                status
            })
        });
        await syncAllFromMySQL();
        closeCorrModal();
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
});

const userForm = document.getElementById("userForm");
const closeUserModal = () => userModal.classList.remove("show");

document.getElementById("openUserForm")?.addEventListener("click", function () {
    userForm.reset();
    userModal.classList.add("show");
});
document.getElementById("closeUserModal")?.addEventListener("click", closeUserModal);
document.getElementById("cancelUserModal")?.addEventListener("click", closeUserModal);
userModal?.addEventListener("click", e => { if (e.target === userModal) closeUserModal(); });

document.getElementById("saveUserBtn")?.addEventListener("click", async function () {
    const staffId = document.getElementById("userStaffId").value.trim().toUpperCase();
    const name = document.getElementById("userFullName").value.trim();
    const email = document.getElementById("userEmail").value.trim();
    const department = document.getElementById("userDepartment").value;
    const role = document.getElementById("userRole").value;
    const password = document.getElementById("userPassword")?.value || "admin123";

    if (!staffId || !name || !email) {
        alert("Please fill in Staff ID, Full Name, and Email.");
        return;
    }

    try {
        await apiRequest("/api/users", {
            method: "POST",
            body: JSON.stringify({
                staffId,
                name,
                email,
                department,
                role,
                status: "Active",
                password
            })
        });
        await syncAllFromMySQL();
        closeUserModal();
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
});

document.addEventListener("click", async function (event) {
    const recordBtn = event.target.closest("[data-action]");
    if (recordBtn) {
        const action = recordBtn.dataset.action;
        const id = recordBtn.dataset.id;

        if (action === "restore") {
            await restoreRecord(id);
            return;
        }
        if (action === "purge") {
            await purgeRecord(id);
            return;
        }

        const record = records.find(item => item.id === id);
        if (!record) return;

        if (action === "view") openDetails(record);
        if (action === "edit") openRecordForm(record);
        if (action === "delete") openDeleteConfirmation(record);
        if (action === "download") downloadRecord(record);
        return;
    }

    const corrBtn = event.target.closest("[data-corr-action]");
    if (corrBtn) {
        const action = corrBtn.dataset.corrAction;
        const id = corrBtn.dataset.id;
        const item = correspondenceList.find(c => c.id === id);
        if (!item) return;

        try {
            if (action === "cycle") {
                const order = ["Pending", "Reviewed", "Completed"];
                const nextStatus = order[(order.indexOf(item.status) + 1) % order.length];
                await apiRequest("/api/correspondence/" + encodeURIComponent(id) + "/status", {
                    method: "PATCH",
                    body: JSON.stringify({ status: nextStatus })
                });
            } else if (action === "delete") {
                await apiRequest("/api/correspondence/" + encodeURIComponent(id), {
                    method: "DELETE"
                });
            }
            await syncAllFromMySQL();
        } catch (error) {
            alert("MySQL Error: " + error.message);
        }
        return;
    }

    const userBtn = event.target.closest("[data-user-action]");
    if (userBtn) {
        const action = userBtn.dataset.userAction;
        const id = userBtn.dataset.id;

        try {
            if (action === "toggle") {
                const user = usersList.find(u => u.staffId === id);
                if (user) {
                    const nextStatus = user.status === "Active" ? "Suspended" : "Active";
                    await apiRequest("/api/users/" + encodeURIComponent(id) + "/status", {
                        method: "PATCH",
                        body: JSON.stringify({ status: nextStatus })
                    });
                }
            } else if (action === "delete") {
                await apiRequest("/api/users/" + encodeURIComponent(id), {
                    method: "DELETE"
                });
            }
            await syncAllFromMySQL();
        } catch (error) {
            alert("MySQL Error: " + error.message);
        }
    }
});

function getAvatarStorageKey() {
    const session = getCurrentSession();
    return session && session.staffId ? "keshie_avatar_" + session.staffId : "keshie_avatar_default";
}

function renderAvatarElement(el, displayName, photoDataUrl) {
    if (!el) return;
    el.style.overflow = "hidden";
    if (photoDataUrl) {
        el.innerHTML = `<img src="${photoDataUrl}" alt="${escapeKeshieHtml(displayName)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;">`;
    } else {
        const initials = (displayName || "DC")
            .split(" ")
            .filter(Boolean)
            .map(word => word[0].toUpperCase())
            .slice(0, 2)
            .join("");
        el.textContent = initials || "DC";
    }
}

function applySettings() {
    document.body.dataset.theme = "lavender";

    const session = getCurrentSession();
    const activeName = (session && session.name) ? session.name : (appSettings.profileName || "Document Controller");
    const activeRole = (session && session.role) ? session.role : "Staff";
    const savedPhoto = localStorage.getItem(getAvatarStorageKey()) || "";

    const orgInput = document.getElementById("settingOrgName");
    const nameInput = document.getElementById("settingProfileName");
    if (orgInput) orgInput.value = appSettings.orgName;
    if (nameInput) nameInput.value = activeName;

    const sidebarOrg = document.getElementById("sidebarOrgName");
    if (sidebarOrg) sidebarOrg.textContent = appSettings.orgName;

    const profileLabel = document.getElementById("profileNameDisplay");
    if (profileLabel) profileLabel.textContent = activeName;

    const sideName = document.getElementById("sidebarUserName");
    const sideRole = document.getElementById("sidebarUserRole");
    if (sideName) sideName.textContent = activeName;
    if (sideRole) sideRole.textContent = activeRole;

    renderAvatarElement(document.getElementById("profileAvatar"), activeName, savedPhoto);
    renderAvatarElement(document.getElementById("sidebarAvatar"), activeName, savedPhoto);
    renderAvatarElement(document.getElementById("settingsAvatarPreview"), activeName, savedPhoto);
}

document.getElementById("profilePicInput")?.addEventListener("change", function () {
    const file = this.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
        alert("Please choose an image smaller than 2 MB.");
        this.value = "";
        return;
    }
    const reader = new FileReader();
    reader.onload = function (e) {
        localStorage.setItem(getAvatarStorageKey(), e.target.result);
        applySettings();
    };
    reader.readAsDataURL(file);
});

document.getElementById("removeProfilePicBtn")?.addEventListener("click", function () {
    localStorage.removeItem(getAvatarStorageKey());
    const input = document.getElementById("profilePicInput");
    if (input) input.value = "";
    applySettings();
});

document.getElementById("saveSettingsBtn")?.addEventListener("click", async function () {
    appSettings.orgName = document.getElementById("settingOrgName").value.trim() || "KACC Construction Sdn. Bhd.";
    appSettings.profileName = document.getElementById("settingProfileName").value.trim() || "Document Controller";

    const session = getCurrentSession();
    if (session) {
        session.name = appSettings.profileName;
        sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    }

    applySettings();
    try {
        await apiRequest("/api/settings", {
            method: "PUT",
            body: JSON.stringify({
                orgName: appSettings.orgName,
                profileName: appSettings.profileName,
                theme: "lavender"
            })
        });
        alert("System preferences saved to MySQL!");
    } catch (error) {
        alert("MySQL Error: " + error.message);
    }
});

document.getElementById("exportDataBtn")?.addEventListener("click", function () {
    const payload = {
        exportedAt: new Date().toISOString(),
        records,
        correspondence: correspondenceList,
        users: usersList,
        settings: appSettings
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "keshie-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
});

document.getElementById("resetDemoBtn")?.addEventListener("click", async function () {
    await syncAllFromMySQL();
    alert("Reloaded latest data from MySQL!");
});

function keshieApplyAuthView() {
    const loginEl = document.getElementById("keshieLoginScreen");
    const dashEl = document.getElementById("keshieDashboardWrap");
    const session = getCurrentSession();

    if (session && session.staffId) {
        if (loginEl) loginEl.style.setProperty("display", "none", "important");
        if (dashEl) dashEl.style.setProperty("display", "block", "important");
        applySettings();
        syncKeshieRoleAccess();
        syncAllFromMySQL();
    } else {
        if (loginEl) loginEl.style.setProperty("display", "flex", "important");
        if (dashEl) dashEl.style.setProperty("display", "none", "important");
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("keshieLoginForm");
    const errBox = document.getElementById("keshieLoginErr");
    const logoutBtn = document.getElementById("keshieLogoutBtn");
    const togglePassBtn = document.getElementById("keshieTogglePass");
    const passInput = document.getElementById("keshieLoginPass");

    if (togglePassBtn && passInput) {
        togglePassBtn.addEventListener("click", () => {
            const isHidden = passInput.type === "password";
            passInput.type = isHidden ? "text" : "password";
            togglePassBtn.textContent = isHidden ? "Hide" : "Show";
        });
    }

    if (form) {
        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            if (errBox) errBox.textContent = "";

            const email = document.getElementById("keshieLoginId").value.trim();
            const password = document.getElementById("keshieLoginPass").value;

            try {
                const res = await fetch("/api/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email, password })
                });
                const data = await res.json();
                if (!res.ok) {
                    if (errBox) errBox.textContent = data.error || "Login failed.";
                    return;
                }
                sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(data));
                keshieApplyAuthView();
            } catch (err) {
                if (errBox) errBox.textContent = "Cannot reach server.";
            }
        });
    }

    if (logoutBtn) {
        logoutBtn.addEventListener("click", () => {
            sessionStorage.removeItem(AUTH_STORAGE_KEY);
            if (form) form.reset();
            keshieApplyAuthView();
        });
    }

    document.getElementById("sidebarToggleBtn")?.addEventListener("click", () => {
        const container = document.querySelector(".dashboard-container");
        if (container) {
            container.classList.toggle("sidebar-collapsed");
        }
    });

    keshieApplyAuthView();
});