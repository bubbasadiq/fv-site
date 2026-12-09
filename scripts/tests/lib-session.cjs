// Shared helpers for API test suites: sign-in with cookie reuse and JSON calls.
const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3030").replace(/\/$/, "");
const LOGIN_DELAY_MS = Number(process.env.AUTH_TEST_LOGIN_DELAY_MS || 10500);
const cookies = new Map();
let lastLogin = 0;

async function signIn(email, password) {
  if (cookies.has(email)) return cookies.get(email);
  const wait = lastLogin + LOGIN_DELAY_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastLogin = Date.now();
  const response = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE_URL },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Sign-in failed for ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  cookies.set(email, cookie);
  return cookie;
}

async function call(email, method, path, body, extraHeaders = {}) {
  const headers = { Cookie: cookies.get(email) || "", Origin: BASE_URL, ...extraHeaders };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.arrayBuffer();
  return { status: response.status, data };
}

let passed = 0;
let failed = 0;
function check(label, condition, detail = "") {
  if (condition) passed += 1;
  else failed += 1;
  console.log(`${condition ? "PASS" : "FAIL"} | ${label}${condition || !detail ? "" : ` | ${detail}`}`);
}
function summary() {
  console.log(`\nResults: ${passed}/${passed + failed} passed.`);
  if (failed) process.exitCode = 1;
}

module.exports = { BASE_URL, signIn, call, check, summary };
