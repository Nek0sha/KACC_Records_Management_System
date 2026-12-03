const express = require("express");
const mysql = require("mysql2/promise");
const path = require("path");
const fs = require("fs");
const multer = require("multer");

const app = express();
const PORT = 3000;

const AUDIT_AUTHORIZED_ROLES = ["administrator", "document controller", "hod", "ceo"];
const FULL_ACCESS_ROLES = ["administrator", "document controller", "hod", "ceo"];

const DEFAULT_RETENTION = {
    Finance: { years: 7, action: "Archive" },
    "Human Resources": { years: 7, action: "Permanent Delete" },
    Engineering: { years: 10, action: "Archive" },
    QS: { years: 10, action: "Archive" },
    Administration: { years: 5, action: "Permanent Delete" }
};

const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
        cb(null, Date.now() + "-" + safeName);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
        const allowed = /\.(pdf|doc|docx|xls|xlsx)$/i;
        if (!allowed.test(file.originalname)) {
            return cb(new Error("Only PDF, DOC, DOCX, XLS, and XLSX files are allowed."));
        }
        cb(null, true);
    }
});

function deletePhysicalFile(fileName) {
    if (!fileName) return;
    const filePath = path.join(uploadDir, path.basename(fileName));
    if (fs.existsSync(filePath)) {
        try {
            fs.unlinkSync(filePath);
        } catch (err) {
            console.error("Failed to remove file:", err.message);
        }
    }
}

function computeDueDate(dateStr, years) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y + Number(years || 7), m - 1, d));
    return dt.toISOString().slice(0, 10);
}

function getActor(req) {
    const rawIp = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "localhost";
    return {
        staffId: String(req.headers["x-user-id"] || "SYSTEM").slice(0, 50),
        name: String(req.headers["x-user-name"] || "System").slice(0, 100),
        role: String(req.headers["x-user-role"] || "Unknown").slice(0, 50),
        ip: String(rawIp).replace("::ffff:", "").slice(0, 60)
    };
}

app.use(express.json());
app.use(express.static(__dirname));

const pool = mysql.createPool({
    host: "host.docker.internal",
    user: "root",
    password: "",
    database: "keshie_edrms",
    waitForConnections: true,
    connectionLimit: 10
});

async function logAudit(actor, actionType, targetId, details) {
    try {
        await pool.query(
            `INSERT INTO audit_logs (staff_id, user_name, user_role, action_type, target_id, details, ip_address)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                actor.staffId || "SYSTEM",
                actor.name || "System",
                actor.role || "Unknown",
                actionType,
                targetId || "—",
                details || "",
                actor.ip || "localhost"
            ]
        );
    } catch (err) {
        console.error("Audit log error:", err.message);
    }
}

async function verifyAuthorizedExecutive(req, res) {
    const staffId = req.headers["x-user-id"];
    if (!staffId) {
        res.status(401).json({ error: "Authentication required." });
        return null;
    }

    const [rows] = await pool.query(
        "SELECT staff_id AS staffId, name, role, status FROM users WHERE staff_id = ?",
        [staffId]
    );

    if (rows.length === 0 || rows[0].status !== "Active") {
        res.status(403).json({ error: "Account inactive or not found." });
        return null;
    }

    const roleLower = (rows[0].role || "").toLowerCase();
    if (!AUDIT_AUTHORIZED_ROLES.includes(roleLower)) {
        res.status(403).json({
            error: "Access denied. Restricted to Document Controller, HOD, CEO, and Administrator."
        });
        return null;
    }

    return rows[0];
}

app.post("/api/login", async (req, res) => {
    const { email, password } = req.body;
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "localhost")
        .replace("::ffff:", "")
        .slice(0, 60);

    try {
        const [rows] = await pool.query(
            "SELECT staff_id AS staffId, name, email, department, role, status FROM users WHERE (email = ? OR staff_id = ?) AND password = ?",
            [email, email, password]
        );

        if (rows.length === 0) {
            await logAudit(
                { staffId: email || "UNKNOWN", name: "Unknown User", role: "Guest", ip },
                "LOGIN_FAILED",
                email || "—",
                "Failed sign-in attempt (invalid email/Staff ID or password)."
            );
            return res.status(401).json({ error: "Invalid email/Staff ID or password." });
        }

        const user = rows[0];
        if (user.status !== "Active") {
            await logAudit(
                { staffId: user.staffId, name: user.name, role: user.role, ip },
                "LOGIN_FAILED",
                user.staffId,
                "Blocked sign-in attempt from suspended account."
            );
            return res.status(403).json({ error: "Your account is suspended. Contact an Administrator." });
        }

        await logAudit(
            { staffId: user.staffId, name: user.name, role: user.role, ip },
            "LOGIN_SUCCESS",
            user.staffId,
            "Signed in to KESHIE EDRMS (" + user.department + ")."
        );

        res.json(user);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/audit-logs", async (req, res) => {
    try {
        const authorizedUser = await verifyAuthorizedExecutive(req, res);
        if (!authorizedUser) return;

        const [rows] = await pool.query(`
            SELECT
                id,
                staff_id AS staffId,
                user_name AS userName,
                user_role AS userRole,
                action_type AS actionType,
                target_id AS targetId,
                details,
                ip_address AS ipAddress,
                created_at AS createdAt
            FROM audit_logs
            ORDER BY created_at DESC
            LIMIT 300
        `);

        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/records", async (req, res) => {
    try {
        const role = String(req.headers["x-user-role"] || "").trim().toLowerCase();
        const userDept = String(req.headers["x-user-department"] || "").trim();

        let sql = `
            SELECT
                id,
                title,
                department,
                classification,
                sub_series AS subSeries,
                security_grading AS securityGrading,
                DATE_FORMAT(registration_date, '%Y-%m-%d') AS date,
                format,
                location,
                description,
                status,
                deleted,
                file_name AS fileName,
                retention_years AS retentionYears,
                DATE_FORMAT(retention_due_date, '%Y-%m-%d') AS retentionDueDate,
                disposition_action AS dispositionAction,
                legal_hold AS legalHold,
                uploaded_by AS uploadedBy,
                created_at AS createdAt,
                updated_at AS updatedAt
            FROM records
            WHERE 1=1
        `;
        const params = [];

        if (role && !FULL_ACCESS_ROLES.includes(role) && userDept) {
            sql += " AND LOWER(TRIM(department)) = LOWER(?)";
            params.push(userDept);
        }

        sql += " ORDER BY created_at ASC";
        const [rows] = await pool.query(sql, params);
        res.json(rows.map(r => ({
            ...r,
            deleted: Boolean(r.deleted),
            legalHold: Boolean(r.legalHold)
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post("/api/records", upload.single("file"), async (req, res) => {
    const actor = getActor(req);
    const {
        id,
        title,
        department,
        classification,
        subSeries,
        securityGrading,
        date,
        format,
        location,
        description,
        status,
        retentionYears,
        dispositionAction,
        legalHold
    } = req.body;

    const defaults = DEFAULT_RETENTION[department] || { years: 7, action: "Archive" };
    const finalYears = Math.max(1, Number(retentionYears || defaults.years));
    const finalAction = dispositionAction || defaults.action;
    const dueDate = computeDueDate(date, finalYears);
    const savedFileName = req.file ? req.file.filename : "";
    const uploadedBy = actor.name !== "System" ? actor.name + " (" + actor.staffId + ")" : "Document Controller";
    const finalSubSeries = subSeries || "General Operations";
    const finalSecurityGrading = securityGrading || "Internal";
    const finalLegalHold = (legalHold === "1" || legalHold === "true" || legalHold === true) ? 1 : 0;

    try {
        await pool.query(
            `INSERT INTO records (
                id, title, department, classification, sub_series, security_grading,
                registration_date, format, location, description, status, file_name,
                retention_years, retention_due_date, disposition_action, legal_hold, uploaded_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                id, title, department, classification, finalSubSeries, finalSecurityGrading,
                date, format, location || "", description || "", status || "Active", savedFileName,
                finalYears, dueDate, finalAction, finalLegalHold, uploadedBy
            ]
        );

        const cleanFile = savedFileName ? savedFileName.replace(/^\d+-/, "") : "No file attached";
        await logAudit(
            actor,
            "RECORD_UPLOAD",
            id,
            `Registered "${title}" (${department} | ${finalSubSeries} | ${finalSecurityGrading}${finalLegalHold ? " | LEGAL HOLD" : ""}) | File: ${cleanFile} | Retention: ${finalYears} yrs (${finalAction}, due ${dueDate || "N/A"})`
        );

        res.status(201).json({ message: "Record created", fileName: savedFileName, retentionDueDate: dueDate });
    } catch (err) {
        if (req.file) deletePhysicalFile(req.file.filename);
        res.status(500).json({ error: err.message });
    }
});

app.put("/api/records/:id", upload.single("file"), async (req, res) => {
    const actor = getActor(req);
    const {
        id,
        title,
        department,
        classification,
        subSeries,
        securityGrading,
        date,
        format,
        location,
        description,
        status,
        removeFile,
        retentionYears,
        dispositionAction,
        legalHold
    } = req.body;

    try {
        const [existingRows] = await pool.query(
            "SELECT file_name, retention_years, disposition_action, sub_series, security_grading FROM records WHERE id = ?",
            [req.params.id]
        );
        if (existingRows.length === 0) {
            if (req.file) deletePhysicalFile(req.file.filename);
            return res.status(404).json({ error: "Record not found." });
        }

        const oldFileName = existingRows[0].file_name || "";
        let finalFileName = oldFileName;

        if (req.file) {
            finalFileName = req.file.filename;
        } else if (removeFile === "true") {
            finalFileName = "";
        }

        const finalYears = Math.max(1, Number(retentionYears || existingRows[0].retention_years || 7));
        const finalAction = dispositionAction || existingRows[0].disposition_action || "Archive";
        const dueDate = computeDueDate(date, finalYears);
        const finalSubSeries = subSeries || existingRows[0].sub_series || "General Operations";
        const finalSecurityGrading = securityGrading || existingRows[0].security_grading || "Internal";
        const finalLegalHold = (legalHold === "1" || legalHold === "true" || legalHold === true) ? 1 : 0;

        await pool.query(
            `UPDATE records
             SET id = ?, title = ?, department = ?, classification = ?, sub_series = ?,
                 security_grading = ?, registration_date = ?, format = ?, location = ?,
                 description = ?, status = ?, file_name = ?, retention_years = ?,
                 retention_due_date = ?, disposition_action = ?, legal_hold = ?
             WHERE id = ?`,
            [
                id, title, department, classification, finalSubSeries, finalSecurityGrading,
                date, format, location || "", description || "", status || "Active",
                finalFileName, finalYears, dueDate, finalAction, finalLegalHold, req.params.id
            ]
        );

        if ((req.file || removeFile === "true") && oldFileName && oldFileName !== finalFileName) {
            deletePhysicalFile(oldFileName);
        }

        await logAudit(
            actor,
            "RECORD_EDIT",
            id,
            `Updated "${title}" (${department} | ${finalSubSeries} | ${finalSecurityGrading}${finalLegalHold ? " | LEGAL HOLD" : ""}) | Retention: ${finalYears} yrs (${finalAction}, due ${dueDate || "N/A"})${req.file ? " | Replaced attachment" : ""}`
        );

        res.json({ message: "Record updated", fileName: finalFileName, retentionDueDate: dueDate });
    } catch (err) {
        if (req.file) deletePhysicalFile(req.file.filename);
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/records/:id/download", async (req, res) => {
    const actor = getActor(req);
    try {
        const [rows] = await pool.query("SELECT title, file_name FROM records WHERE id = ?", [req.params.id]);
        if (rows.length === 0 || !rows[0].file_name) {
            return res.status(404).json({ error: "No file attached to this record." });
        }

        const storedName = path.basename(rows[0].file_name);
        const filePath = path.join(uploadDir, storedName);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: "File not found on server. Please re-upload it." });
        }

        const displayName = storedName.replace(/^\d+-/, "");
        await logAudit(
            actor,
            "RECORD_DOWNLOAD",
            req.params.id,
            `Downloaded file "${displayName}" from record "${rows[0].title}".`
        );

        res.download(filePath, displayName);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch("/api/records/:id/archive", async (req, res) => {
    const actor = getActor(req);
    try {
        const [rows] = await pool.query("SELECT title FROM records WHERE id = ?", [req.params.id]);
        await pool.query("UPDATE records SET status = 'Archived', deleted = FALSE WHERE id = ?", [req.params.id]);

        await logAudit(
            actor,
            "RECORD_ARCHIVE",
            req.params.id,
            `Archived record "${rows[0]?.title || req.params.id}" under retention schedule.`
        );

        res.json({ message: "Record archived" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch("/api/records/:id/delete", async (req, res) => {
    const actor = getActor(req);
    try {
        const [rows] = await pool.query("SELECT title FROM records WHERE id = ?", [req.params.id]);
        await pool.query("UPDATE records SET deleted = TRUE WHERE id = ?", [req.params.id]);

        await logAudit(
            actor,
            "RECORD_TRASH",
            req.params.id,
            `Moved "${rows[0]?.title || req.params.id}" to Recycle Bin.`
        );

        res.json({ message: "Moved to Recycle Bin" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch("/api/records/:id/restore", async (req, res) => {
    const actor = getActor(req);
    try {
        const [rows] = await pool.query("SELECT title FROM records WHERE id = ?", [req.params.id]);
        await pool.query("UPDATE records SET deleted = FALSE WHERE id = ?", [req.params.id]);

        await logAudit(
            actor,
            "RECORD_RESTORE",
            req.params.id,
            `Restored "${rows[0]?.title || req.params.id}" from Recycle Bin.`
        );

        res.json({ message: "Record restored" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete("/api/records/:id", async (req, res) => {
    const actor = getActor(req);
    try {
        const [rows] = await pool.query("SELECT title, file_name FROM records WHERE id = ?", [req.params.id]);
        await pool.query("DELETE FROM records WHERE id = ?", [req.params.id]);

        if (rows.length > 0 && rows[0].file_name) {
            deletePhysicalFile(rows[0].file_name);
        }

        await logAudit(
            actor,
            "RECORD_DISPOSE",
            req.params.id,
            `Permanently destroyed "${rows[0]?.title || req.params.id}" and removed stored file.`
        );

        res.json({ message: "Record permanently deleted" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post("/api/retention/process", async (req, res) => {
    const actor = getActor(req);
    try {
        const authorizedUser = await verifyAuthorizedExecutive(req, res);
        if (!authorizedUser) return;

        const [dueRows] = await pool.query(`
            SELECT id, title, file_name, disposition_action
            FROM records
            WHERE deleted = FALSE
              AND status != 'Archived'
              AND (legal_hold IS NULL OR legal_hold = 0)
              AND retention_due_date IS NOT NULL
              AND retention_due_date <= CURDATE()
        `);

        let archivedCount = 0;
        let deletedCount = 0;

        for (const rec of dueRows) {
            if (rec.disposition_action === "Permanent Delete") {
                await pool.query("DELETE FROM records WHERE id = ?", [rec.id]);
                if (rec.file_name) deletePhysicalFile(rec.file_name);
                deletedCount++;
                await logAudit(
                    actor,
                    "AUTO_DISPOSE",
                    rec.id,
                    `Automated retention policy permanently destroyed overdue record "${rec.title}".`
                );
            } else {
                await pool.query("UPDATE records SET status = 'Archived' WHERE id = ?", [rec.id]);
                archivedCount++;
                await logAudit(
                    actor,
                    "AUTO_ARCHIVE",
                    rec.id,
                    `Automated retention policy archived overdue record "${rec.title}".`
                );
            }
        }

        res.json({
            message: `Retention run complete: ${archivedCount} archived, ${deletedCount} permanently destroyed (Legal Hold records skipped).`,
            archivedCount,
            deletedCount
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/correspondence", async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT
                id,
                ref_no AS refNo,
                subject,
                type,
                party,
                department,
                DATE_FORMAT(corr_date, '%Y-%m-%d') AS date,
                status
            FROM correspondence
            ORDER BY created_at DESC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post("/api/correspondence", async (req, res) => {
    const actor = getActor(req);
    const { id, refNo, subject, type, party, department, date, status } = req.body;
    try {
        await pool.query(
            `INSERT INTO correspondence (id, ref_no, subject, type, party, department, corr_date, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, refNo, subject, type, party, department, date, status]
        );
        await logAudit(actor, "CORRESPONDENCE_ADD", refNo, `Logged ${type} correspondence "${subject}".`);
        res.status(201).json({ message: "Correspondence saved" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch("/api/correspondence/:id/status", async (req, res) => {
    try {
        await pool.query("UPDATE correspondence SET status = ? WHERE id = ?", [req.body.status, req.params.id]);
        res.json({ message: "Status updated" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete("/api/correspondence/:id", async (req, res) => {
    try {
        await pool.query("DELETE FROM correspondence WHERE id = ?", [req.params.id]);
        res.json({ message: "Correspondence deleted" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/users", async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT staff_id AS staffId, name, email, department, role, status FROM users ORDER BY created_at ASC"
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post("/api/users", async (req, res) => {
    const actor = getActor(req);
    const { staffId, name, email, department, role, status, password } = req.body;
    try {
        await pool.query(
            "INSERT INTO users (staff_id, name, email, department, role, status, password) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [staffId, name, email, department, role, status || "Active", password || "admin123"]
        );
        await logAudit(actor, "USER_CREATE", staffId, `Created user "${name}" with role ${role}.`);
        res.status(201).json({ message: "User created" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch("/api/users/:staffId/status", async (req, res) => {
    const actor = getActor(req);
    try {
        await pool.query("UPDATE users SET status = ? WHERE staff_id = ?", [req.body.status, req.params.staffId]);
        await logAudit(actor, "USER_STATUS", req.params.staffId, `Changed user status to ${req.body.status}.`);
        res.json({ message: "User status updated" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete("/api/users/:staffId", async (req, res) => {
    const actor = getActor(req);
    try {
        await pool.query("DELETE FROM users WHERE staff_id = ?", [req.params.staffId]);
        await logAudit(actor, "USER_DELETE", req.params.staffId, `Removed user account ${req.params.staffId}.`);
        res.json({ message: "User deleted" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/api/settings", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT setting_key, setting_value FROM system_settings");
        const settings = {};
        rows.forEach(row => {
            settings[row.setting_key] = row.setting_value;
        });
        res.json(settings);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put("/api/settings", async (req, res) => {
    try {
        const entries = Object.entries(req.body);
        for (const [key, value] of entries) {
            await pool.query(
                "INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?",
                [key, value, value]
            );
        }
        res.json({ message: "Settings saved" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
            return res.status(400).json({ error: "File exceeds the 10 MB upload limit." });
        }
        return res.status(400).json({ error: err.message });
    }
    if (err) {
        return res.status(400).json({ error: err.message });
    }
    next();
});

app.listen(PORT, () => {
    console.log("KESHIE server running at http://localhost:" + PORT);
});