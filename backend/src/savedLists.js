// The last good list read from the event website, kept in the event's website_lists table, so the feedback form
// keeps its speaker sessions and upcoming conferences questions when the website is slow or down, and after a
// restart. Called inside the request's withDatabase. A database error is only logged, it never fails the request.
const { query } = require("./db");

/** The saved list, or null when there is none or it cannot be read. */
async function loadList(name) {
  try {
    const [row] = await query("SELECT data FROM website_lists WHERE name = ?", [name]);
    if (!row) return null;
    const data = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
    return Array.isArray(data) ? data : null;
  } catch (err) {
    console.error(`Saved list ${name} not read, ${err.message}`);
    return null;
  }
}

/** Saves a list read from the website. An empty list is never saved, it would replace a good one. */
async function saveList(name, list) {
  if (!Array.isArray(list) || !list.length) return;
  try {
    await query(
      `INSERT INTO website_lists (name, data, fetched_at) VALUES (?, ?, UTC_TIMESTAMP(6))
       ON DUPLICATE KEY UPDATE data = VALUES(data), fetched_at = VALUES(fetched_at)`,
      [name, JSON.stringify(list)]
    );
  } catch (err) {
    console.error(`Saved list ${name} not written, ${err.message}`);
  }
}

module.exports = { loadList, saveList };
