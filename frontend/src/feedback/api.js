import axios from "axios";

export const UNAUTHORIZED_EVENT = "admin:unauthorized";

// Public endpoints never carry the admin token, so a stale token cannot break the attendee form or the lucky draw.
const PUBLIC_PATHS = [
  "/",
  "/attendees/",
  "/registered-attendees/",
  "/wifi/",
  "/feedback/submit/",
  "/auth/login/",
  "/lucky-draw/pool/",
  "/lucky-draw/spin/",
  "/lucky-draw/reveal/",
  "/lucky-draw/winners/",
];

// The event whose API every call goes to, set by EventProvider from the code in the address.
let eventCode = null;

export function setEventCode(code) {
  eventCode = code;
}

export function getEventCode() {
  return eventCode;
}

/** Browser storage key for this event, so each event keeps its own sign in, submission and draw state. */
export function eventKey(name) {
  return `${name}:${eventCode}`;
}

export const tokenKey = () => eventKey("adminToken");

const api = axios.create({
  // No localhost fallback. npm start gets it from .env.development, a production build from the REACT_APP_API_URL variable.
  baseURL: process.env.REACT_APP_API_URL,
  withCredentials: true,
});

function readToken() {
  try {
    return localStorage.getItem(tokenKey());
  } catch (e) {
    return null;
  }
}

// Paths are written without the event, for example "/attendees/", and sent to /events/<code>/attendees/.
api.interceptors.request.use((config) => {
  config.path = config.url;
  config.url = `/events/${encodeURIComponent(eventCode)}${config.url}`;
  const token = readToken();
  if (token && !PUBLIC_PATHS.includes(config.path)) config.headers.Authorization = `Token ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 401 && !PUBLIC_PATHS.includes(err.config?.path)) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    return Promise.reject(err);
  }
);

export function errorMessage(err, fallback = "Something went wrong, try again.") {
  const data = err?.response?.data;
  if (!err?.response) return "Cannot reach the server, check that the backend is running.";
  if (typeof data === "string") return fallback;
  if (Array.isArray(data?.detail)) return data.detail[0];
  if (data?.detail) return data.detail;
  // A field error, { field: ["message"] }, also nested one level as { new_attendee: { email: ["message"] } }.
  const firstMessage = (value) => {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(firstMessage).find(Boolean) || "";
    if (value && typeof value === "object") return Object.values(value).map(firstMessage).find(Boolean) || "";
    return "";
  };
  return (data && typeof data === "object" && firstMessage(data)) || fallback;
}

/**
 * Address of an image or video for the page. Files uploaded on the admin Event Details page are saved as
 * /uploads/<code>/<file> and served by the API, every other value (a site path or full URL) is used as it is.
 */
export function mediaUrl(value) {
  if (typeof value !== "string" || !value.startsWith("/uploads/")) return value || "";
  return `${String(api.defaults.baseURL).replace(/\/+$/, "")}${value}`;
}

export function padId(id, length) {
  return String(id).padStart(length || 3, "0");
}

export default api;
