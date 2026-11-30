// The feedback submission number, the raffle entry number, starts at FEEDBACK_START_NUMBER (51 by default) in every
// event, not at 1. It is the AUTO_INCREMENT of feedback_submissions, raised to the start number by npm run migrate and
// again every time the server starts, so a database made or emptied by hand still starts there. It is only ever raised,
// never lowered, so a number already given to an attendee is not handed out again.

const config = require("./config");
const { query } = require("./db");

/** The configured start number, or 1 when FEEDBACK_START_NUMBER is not a whole number from 1 up. */
function startNumber() {
  const n = config.feedbackStartNumber;
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/**
 * Raises the next submission number of the current event's database to the start number when it is below it. Runs inside
 * withDatabase. Returns the number set, or null when nothing changed.
 */
async function ensureSubmissionStart() {
  const start = startNumber();
  // information_schema keeps AUTO_INCREMENT in a cache for a day by default, 0 reads the live value.
  await query("SET SESSION information_schema_stats_expiry = 0");
  const [row] = await query(
    "SELECT AUTO_INCREMENT AS next FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_submissions'"
  );
  if (!row) return null;
  const [max] = await query("SELECT COALESCE(MAX(id), 0) AS id FROM feedback_submissions");
  const next = Math.max(Number(row.next) || 1, Number(max.id) + 1);
  if (next >= start) return null;
  await query(`ALTER TABLE feedback_submissions AUTO_INCREMENT = ${start}`);
  return start;
}

module.exports = { ensureSubmissionStart, startNumber };
