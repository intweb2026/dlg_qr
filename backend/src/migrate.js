const fs = require("fs");
const path = require("path");

const config = require("./config");
const { query, serverConnection, withDatabase } = require("./db");
const { loadDetailsRow, moveLinksIntoMenu, movePublicMedia } = require("./eventDetails");
const { loadSettings } = require("./models");
const { makePassword } = require("./passwords");
const roles = require("./roles");
const { ensureSubmissionStart } = require("./submissionStart");

const SCHEMA = path.join(__dirname, "..", "db", "schema.sql");

// [table, column, definition, after], kept the same as db/schema.sql.
const ADDED_COLUMNS = [
  ["event_details", "wifi_security", "varchar(10) NOT NULL DEFAULT 'WPA'", "wifi_password"],
  ["event_details", "wifi_hidden", "tinyint(1) NOT NULL DEFAULT 0", "wifi_security"],
  ["admin_users", "role", "varchar(20) NOT NULL DEFAULT 'admin'", "is_active"],
  ["attendees", "is_walk_in", "tinyint(1) NOT NULL DEFAULT 0", "company_name"],
  ["feedback_submissions", "userAliesName", "varchar(255) NOT NULL DEFAULT ''", "feedback_data"],
  ["feedback_submissions", "userComapnyAliesName", "varchar(255) NOT NULL DEFAULT ''", "userAliesName"],
  ["form_settings", "crm_synced_at", "datetime(6) DEFAULT NULL", "spin_duration_seconds"],
  ["form_settings", "crm_synced_count", "int unsigned DEFAULT NULL", "crm_synced_at"],
  ["form_settings", "form_open_auto", "tinyint(1) NOT NULL DEFAULT 0", "crm_synced_count"],
  ["form_settings", "report_sent_at", "datetime(6) DEFAULT NULL", "form_open_auto"],
  ["form_settings", "report_sent_count", "int unsigned DEFAULT NULL", "report_sent_at"],
  ["form_settings", "form_closed", "tinyint(1) NOT NULL DEFAULT 0", "form_open_auto"],
];

// [old table, new table, [old index, new index]...], tables that were renamed. The old table keeps its rows. This runs before
// db/schema.sql, which would otherwise make an empty table under the new name.
const RENAMED_TABLES = [["outbound_log", "logbook", [["outbound_log_created_idx", "logbook_created_idx"], ["outbound_log_kind_idx", "logbook_kind_idx"]]]];

// [table, index, columns], indexes of db/schema.sql that an older table made before them does not have.
const ADDED_INDEXES = [["attendees", "attendees_is_walk_in_idx", "`is_walk_in`"]];

// [table, column] no longer used, dropped from databases made before they were removed from db/schema.sql.
const DROPPED_COLUMNS = [["event_details", "venue_name"]];

/**
 * Creates the event's database when it does not exist, then any missing tables, the form settings row
 * and the default admin accounts. Safe to run again.
 */
async function migrate(event, { log = () => {} } = {}) {
  const conn = await serverConnection(event.database);
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${event.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  } finally {
    await conn.end();
  }

  await withDatabase(event.database, async () => {
    for (const [from, to, indexes] of RENAMED_TABLES) {
      const tables = await query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?)", [from, to]);
      const names = tables.map((t) => t.name);
      if (!names.includes(from) || names.includes(to)) continue;
      await query(`RENAME TABLE \`${from}\` TO \`${to}\``);
      for (const [oldIndex, newIndex] of indexes) {
        const found = await query(
          "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
          [to, oldIndex]
        );
        if (found.length) await query(`ALTER TABLE \`${to}\` RENAME INDEX \`${oldIndex}\` TO \`${newIndex}\``);
      }
      log(`${event.code}: renamed table ${from} to ${to}.`);
    }
    const sql = fs.readFileSync(SCHEMA, "utf8").replace(/^\s*--.*$/gm, "");
    for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
      await query(statement);
    }
    // Columns added after the first release. CREATE TABLE IF NOT EXISTS leaves older tables as they are.
    for (const [table, column, definition, after] of ADDED_COLUMNS) {
      const found = await query(
        "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
        [table, column]
      );
      if (found.length) continue;
      await query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition} AFTER \`${after}\``);
      log(`${event.code}: added ${table}.${column}.`);
    }
    for (const [table, index, columns] of ADDED_INDEXES) {
      const found = await query(
        "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
        [table, index]
      );
      if (found.length) continue;
      await query(`ALTER TABLE \`${table}\` ADD INDEX \`${index}\` (${columns})`);
      log(`${event.code}: added index ${index} on ${table}.`);
    }
    for (const [table, column] of DROPPED_COLUMNS) {
      const found = await query(
        "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
        [table, column]
      );
      if (!found.length) continue;
      await query(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``);
      log(`${event.code}: dropped ${table}.${column}.`);
    }
    // Submissions from before the alias existed take the name and company on the attendee list.
    const filled = await query(
      `UPDATE feedback_submissions s JOIN attendees a ON a.attendee_id = s.attendee_id
       SET s.userAliesName = IF(s.userAliesName = '', a.full_name, s.userAliesName),
           s.userComapnyAliesName = IF(s.userComapnyAliesName = '', a.company_name, s.userComapnyAliesName)
       WHERE s.userAliesName = '' OR s.userComapnyAliesName = ''`
    );
    if (filled.affectedRows) log(`${event.code}: filled the alias on ${filled.affectedRows} older submissions.`);
    const raised = await ensureSubmissionStart();
    if (raised) log(`${event.code}: the next feedback submission number is ${raised}.`);
    log(`${event.code}: tables in ${event.database} are up to date.`);

    await loadSettings();
    // The Event Details row and the default menu, copied from events.json the first time.
    await moveLinksIntoMenu({ log: (message) => log(`${event.code}: ${message}`) });
    await movePublicMedia({ log: (message) => log(`${event.code}: ${message}`) });
    await loadDetailsRow(event);
    // The support role was first called "technician". Accounts saved with that word take the new one, they stay signed in.
    const renamed = await query("UPDATE admin_users SET role = ? WHERE role = ?", [roles.SUPPORT, "technician"]);
    if (renamed.affectedRows) log(`${event.code}: changed ${renamed.affectedRows} account(s) from the technician role to ${roles.SUPPORT}.`);
    for (const [username, password, fullName] of config.defaultAdmins) {
      const exists = await query("SELECT 1 FROM admin_users WHERE username = ?", [username]);
      if (exists.length) continue;
      await query(
        "INSERT INTO admin_users (username, password, full_name, is_active, created_at) VALUES (?, ?, ?, 1, UTC_TIMESTAMP(6))",
        [username, await makePassword(password), fullName]
      );
      log(`${event.code}: created admin user ${username}.`);
    }
    await applyStartNumber(event, { log });
  });
}

/**
 * Makes the next feedback submission number FEEDBACK_START_NUMBER while the event has no submissions. Once there is a
 * submission it does nothing, so entry numbers already given out never change. Runs inside withDatabase.
 */
async function applyStartNumber(event, { log = () => {} } = {}) {
  const start = config.feedbackStartNumber;
  if (!Number.isInteger(start) || start < 1) return;
  const [{ count }] = await query("SELECT COUNT(*) AS count FROM feedback_submissions");
  if (count) return;
  const [row] = await query(
    "SELECT AUTO_INCREMENT AS next FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_submissions'"
  );
  if (Number(row?.next) === start) return;
  await query(`ALTER TABLE feedback_submissions AUTO_INCREMENT = ${start}`);
  log(`${event.code}: the first feedback submission will be number ${start}.`);
}

module.exports = { migrate, applyStartNumber };
