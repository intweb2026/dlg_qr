// The upcoming conferences for the feedback form's last question, read from the event's own website.
// The site is server rendered and puts its data in window.__INITIAL_DATA__; its upcomingEvents are used,
// or its otherEvents when upcomingEvents is empty. Both empty, or the site not reachable, gives the last good
// list, kept in the database (savedLists.js), and the form leaves the question out only when there has never been one.

const config = require("../config");
const { loadList, saveList } = require("../savedLists");

// Timeouts and cache lengths are in config.js, timing.upcomingConferences.
const TIMING = config.timing.upcomingConferences;
// The name of the last good list in the website_lists table.
const SAVED_AS = "upcoming_conferences";

// Event code to { at, ttl, list }, so the website is fetched at most once per 10 minutes per event.
const cache = new Map();

/** The JSON object assigned to window.__INITIAL_DATA__ in the page, or null when there is none. */
function initialData(html) {
  const marker = html.indexOf("window.__INITIAL_DATA__");
  if (marker === -1) return null;
  const start = html.indexOf("{", marker);
  if (start === -1) return null;
  // Find the closing brace of that object, skipping braces inside strings.
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  return null;
}

/** Name, dates and location of each event in the site's data, upcomingEvents first, otherEvents as the fallback. */
function conferencesFrom(data) {
  const pick = (key) => (Array.isArray(data?.[key]) ? data[key] : []);
  const events = pick("upcomingEvents").length ? pick("upcomingEvents") : pick("otherEvents");
  return events
    .map((e) => ({
      name: String(e.eventname || "").trim(),
      dates: String(e.eventdate || "").trim(),
      location: String(e.eventlocation || "").trim(),
    }))
    .filter((e) => e.name);
}

async function fetchConferences(website) {
  const res = await fetch(website, {
    headers: { "User-Agent": "event-feedback-form", Accept: "text/html" },
    signal: AbortSignal.timeout(TIMING.requestTimeout),
  });
  if (!res.ok) throw new Error(`${website} answered ${res.status}`);
  return conferencesFrom(initialData(await res.text()));
}

/** The event website did not answer and there is no earlier list, the form retries (FeedbackForm.js). */
const unavailable = (res) => res.status(503).json({ detail: "The event website did not answer.", code: "website_unavailable" });

async function upcomingConferences(req, res) {
  const { code } = req.event;
  const website = req.event.links?.website;
  if (!website) return res.json([]);

  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.failed && !hit.list.length ? unavailable(res) : res.json(hit.list);

  try {
    const list = await fetchConferences(website);
    if (!list.length) throw new Error(`${website} has no upcoming conferences in its page data`);
    cache.set(code, { at: Date.now(), ttl: TIMING.cache, list });
    await saveList(SAVED_AS, list);
    return res.json(list);
  } catch (err) {
    console.error(`Upcoming conferences for ${code}: ${err.message}`);
    // Keep the last good list, from memory or else from the database. Without one the form is told the site failed,
    // so it retries (FeedbackForm.js), and each retry asks the site again once TIMING.failureCache has passed.
    const list = hit?.list?.length ? hit.list : (await loadList(SAVED_AS)) || [];
    cache.set(code, { at: Date.now(), ttl: TIMING.failureCache, list, failed: true });
    return list.length ? res.json(list) : unavailable(res);
  }
}

module.exports = { upcomingConferences, initialData, conferencesFrom };
