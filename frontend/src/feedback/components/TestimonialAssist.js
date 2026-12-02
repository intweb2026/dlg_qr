import { useLayoutEffect, useRef } from "react";
import api, { eventKey } from "../api";

const MIN_WORDS = 3;

const SUGGESTION_LIMIT = 5;

const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

// One form session is one browser tab on one event. Its id goes with each request, so the API can allow
// 5 polishes per session; the number left is kept here too, so the form stops asking at 0.
function readSession() {
  try {
    let id = sessionStorage.getItem(eventKey("testimonialSession"));
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(eventKey("testimonialSession"), id);
    }
    const left = sessionStorage.getItem(eventKey("testimonialLeft"));
    return { id, left: left === null ? SUGGESTION_LIMIT : Number(left) };
  } catch {
    return { id: `nostore-${Math.random().toString(36).slice(2, 12)}`, left: SUGGESTION_LIMIT };
  }
}

function saveLeft(left) {
  try {
    sessionStorage.setItem(eventKey("testimonialLeft"), String(left));
  } catch {
    /* storage blocked, the API still enforces the limit */
  }
}

/**
 * Polish and Roll back for a text question with "aiSuggestion". Nothing goes to the AI until the attendee presses
 * Polish, which needs at least 3 words. The polished wording replaces the text in the box, and the text it replaced
 * is kept, so Roll back puts it back; each press of Roll back undoes one Polish. Everything is kept in the form's
 * answers, so a refresh keeps it:
 *   assist  { status, basis, polished, history }  status is idle, loading or limit; basis is the text being
 *           polished; polished is the last polished wording, Polish stays disabled while the box still holds it; history is the texts replaced by Polish, oldest first, so history[0] is the attendee's own words.
 *   consent "Yes" or "No", the answer to the marketing question under the box.
 */
export function testimonialHelper(q, answers, setAnswers) {
  const assistKey = `${q.key}_assist`;
  const consentKey = `${q.key}_consent`;
  const assist = answers[assistKey] || { status: "idle" };
  const history = Array.isArray(assist.history) ? assist.history : [];
  const setAssist = (next) =>
    setAnswers((a) => ({ ...a, [assistKey]: typeof next === "function" ? next(a[assistKey] || { status: "idle" }) : next }));

  const requestSuggestion = (text) => {
    const basis = text.trim();
    if (wordCount(basis) < MIN_WORDS || assist.status === "loading") return;
    const session = readSession();
    if (session.left <= 0) {
      setAssist((cur) => ({ ...cur, status: "limit" }));
      return;
    }
    setAssist((cur) => ({ ...cur, status: "loading", basis }));
    api
      .post("/feedback/suggest-testimonial/", { text: basis, session: session.id })
      .then(({ data }) => {
        if (Number.isInteger(data.remaining)) saveLeft(data.remaining);
        // The polished text goes in the box, the text it replaces is kept for Roll back.
        setAnswers((a) => {
          const cur = a[assistKey] || { status: "idle" };
          if (cur.basis !== basis || String(a[q.key] || "").trim() !== basis) return { ...a, [assistKey]: { ...cur, status: "idle" } };
          const past = Array.isArray(cur.history) ? cur.history : [];
          return { ...a, [q.key]: data.suggestion, [assistKey]: { status: "idle", history: [...past, String(a[q.key] || "")], polished: data.suggestion } };
        });
      })
      // No key, Gemini busy or failing, or out of attempts: the text stays as typed. Nothing is shown about a failure,
      // the attendee just sees Polish ready again. Running out of the 5 polishes is told, and so is text that is not
      // feedback on the event (a question to the AI, a test message, a link); Polish then waits until the text changes.
      .catch((err) => {
        const data = err?.response?.data || {};
        if (Number.isInteger(data.remaining)) saveLeft(data.remaining);
        const status = data.code === "limit_reached" ? "limit" : "idle";
        const declined = data.code === "not_feedback" ? basis : undefined;
        setAssist((cur) => (cur.basis === basis ? { ...cur, status, declined } : cur));
      });
  };

  // Puts back the text from before the last Polish.
  const rollBack = () =>
    setAnswers((a) => {
      const cur = a[assistKey] || { status: "idle" };
      const past = Array.isArray(cur.history) ? cur.history : [];
      if (past.length === 0) return a;
      return { ...a, [q.key]: past[past.length - 1], [assistKey]: { ...cur, status: "idle", history: past.slice(0, -1), polished: undefined } };
    });

  return {
    assist,
    text: String(answers[q.key] || ""),
    canRollBack: history.length > 0 && assist.status !== "loading",
    requestSuggestion,
    rollBack,
    // Yes is picked until the attendee picks No.
    consent: answers[consentKey] === "No" ? "No" : "Yes",
    setConsent: (v) => setAnswers((a) => ({ ...a, [consentKey]: v })),
  };
}

/** The attendee's own words, before the first Polish, or undefined when Polish was not used. */
export function testimonialOriginal(answers, key) {
  const history = answers[`${key}_assist`]?.history;
  return Array.isArray(history) && history.length > 0 ? String(history[0]).trim() : undefined;
}

const MAX_BOX_HEIGHT = 340;

/**
 * The text box grows with what is typed so the attendee can read all of it, from the box's minimum height up to
 * MAX_BOX_HEIGHT. Longer text scrolls inside the box, so it never takes over the page.
 */
export function AutoGrowTextarea({ value, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      el.style.height = "auto";
      const min = parseFloat(getComputedStyle(el).minHeight) || 0;
      const wanted = Math.max(el.scrollHeight + 2, min);
      el.style.height = `${Math.min(wanted, MAX_BOX_HEIGHT)}px`;
      el.style.overflowY = wanted > MAX_BOX_HEIGHT ? "auto" : "hidden";
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);
  return <textarea ref={ref} value={value} {...props} />;
}

const SPARKLE = (
  <svg className="dlgfb-polish-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6z" />
    <path d="M18 13l.9 2.1L21 16l-2.1.9L18 19l-.9-2.1L15 16l2.1-.9z" />
  </svg>
);

/** Polish, at the bottom right of the text box. It is the only thing that sends text to the AI, from 3 words. */
export function PolishButton({ text, helper }) {
  const { assist, requestSuggestion } = helper;
  const loading = assist.status === "loading";
  const tooShort = wordCount(text) < MIN_WORDS;
  // Polishing the polished wording again would give the same thing, so Polish waits until the text is changed.
  const unchanged =
    (typeof assist.polished === "string" && text.trim() === assist.polished.trim()) ||
    (typeof assist.declined === "string" && text.trim() === assist.declined);
  return (
    <button
      type="button"
      className="dlgfb-polish-btn"
      disabled={loading || assist.status === "limit" || tooShort || unchanged}
      onClick={() => requestSuggestion(text)}
      title={tooShort ? `Write at least ${MIN_WORDS} words to polish` : unchanged ? "Change the text to polish it again" : "Rewrite your words with AI"}
    >
      {!loading && SPARKLE}
      {loading ? "Polishing..." : "Polish"}
    </button>
  );
}

/** Roll back, beside Polish. Puts back the text from before the last Polish. */
export function RollBackButton({ helper }) {
  const { canRollBack, rollBack } = helper;
  // Shown only once there is a Polish to undo, so the box shows Polish alone at first.
  if (!canRollBack) return null;
  return (
    <button
      type="button"
      className="dlgfb-polish-btn dlgfb-rollback-btn"
      disabled={!canRollBack}
      onClick={rollBack}
      title={canRollBack ? "Go back to your text before the last Polish" : "Nothing to roll back yet"}
    >
      Roll back
    </button>
  );
}

/** The note when all the polishes are used, and the marketing question with Yes and No under the box. */
export default function TestimonialAssist({ q, helper }) {
  const { assist, text, consent, setConsent } = helper;
  // Shown while the box still holds the text Polish declined.
  const declined = typeof assist.declined === "string" && String(text || "").trim() === assist.declined;
  const name = `${q.key}_consent`;
  return (
    <>
      {declined && assist.status !== "limit" && (
        <p className="dlgfb-testimonial-note" role="status">
          Write a few words about your experience at the event, such as the sessions, speakers or networking.
        </p>
      )}
      {assist.status === "limit" && <p className="dlgfb-testimonial-note">You have used all {SUGGESTION_LIMIT} polishes, your own words will be used.</p>}

      {q.consentLabel && (
        <div className="dlgfb-testimonial-consent" role="radiogroup" aria-labelledby={`${name}-label`}>
          <p className="dlgfb-testimonial-consent-q" id={`${name}-label`}>
            {q.consentLabel}
          </p>
          <div className="dlgfb-testimonial-consent-options">
            {["Yes", "No"].map((opt) => (
              <label key={opt} className={`dlgfb-form-radio dlgfb-testimonial-consent-opt${consent === opt ? " dlgfb-is-selected" : ""}`}>
                <input type="radio" className="dlgfb-sr-only" name={name} value={opt} checked={consent === opt} onChange={() => setConsent(opt)} />
                <span className="dlgfb-form-radio-mark" aria-hidden="true" />
                <span>{opt}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
