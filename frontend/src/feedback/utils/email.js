// The same email check as the backend (isEmail in backend/src/validation.js, Django's EmailValidator), so an address
// the form accepts is not refused by the server afterwards. Keep the two in step.

const EMAIL_USER =
  /^(?:[-!#$%&'*+/=?^_`{}|~0-9A-Z]+(?:\.[-!#$%&'*+/=?^_`{}|~0-9A-Z]+)*|"(?:[\x01-\x08\x0b\x0c\x0e-\x1f!#-[\]-\x7f]|\[\x01-\x09\x0b\x0c\x0e-\x7f])*")$/i; // eslint-disable-line no-control-regex
const EMAIL_DOMAIN = /^(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z0-9-]{2,63}(?<!-)$/i;
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/** A domain with accents, such as bücher.de, in its ASCII form (xn--bcher-kva.de), or "" when it is not a host name. */
function toAscii(domain) {
  try {
    return new URL(`http://${domain}`).hostname;
  } catch {
    return "";
  }
}

export function isValidEmail(value) {
  const text = String(value || "").trim();
  if (!text || !text.includes("@") || text.length > 320) return false;
  const at = text.lastIndexOf("@");
  const user = text.slice(0, at);
  const domain = text.slice(at + 1);
  if (!EMAIL_USER.test(user)) return false;
  if (domain === "localhost" || EMAIL_DOMAIN.test(domain)) return true;
  const literal = /^\[([A-F0-9:.]+)\]$/i.exec(domain);
  if (literal) return IPV4.test(literal[1]) || (literal[1].includes(":") && toAscii(`[${literal[1]}]`) !== "");
  const ascii = toAscii(domain);
  return Boolean(ascii) && ascii !== domain.toLowerCase() && EMAIL_DOMAIN.test(ascii);
}
