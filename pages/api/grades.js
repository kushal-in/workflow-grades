import axios from "axios";
import * as cheerio from "cheerio";
import { createHash } from "crypto";
import { HttpsProxyAgent } from "https-proxy-agent";

export const config = {
  api: { bodyParser: { sizeLimit: "2kb" } },
  maxDuration: 30,
};

const HOST = "workflow.iitm.ac.in";
const LOGIN_URL = `https://${HOST}/student/Authenticate.aspx`;
const GRADES_URL = `https://${HOST}/student/GradeInfo.aspx`;
const PROXY = "remote.iitm.ac.in:8372";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0";
const ROLL_RE = /^[a-z]{2,3}\d{2}[a-z]\d{3,4}$/;

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Best-effort, per-instance limiter (the real limit is the Vercel WAF rule, see README).
// Holds only hashed keys + counters in memory for the window; nothing is persisted.
const hits = new Map();
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  const h = createHash("sha256").update(key).digest("hex");
  const e = hits.get(h);
  if (!e || e.reset < now) {
    hits.set(h, { n: 1, reset: now + windowMs });
    return false;
  }
  return ++e.n > max;
}

function clientIp(req) {
  return (req.headers["x-real-ip"] || req.headers["x-forwarded-for"]?.split(",")[0] || req.socket?.remoteAddress || "?").trim();
}

function sameOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin") return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Cookie jar: name -> value, so a rotated session cookie replaces the old one instead of duplicating it
function storeCookies(jar, setCookie) {
  for (const c of setCookie || []) {
    const pair = c.split(";")[0];
    const i = pair.indexOf("=");
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}
const cookieHeader = (jar) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

// One request, following redirects manually and only within workflow.iitm.ac.in over https
async function fetchPage(url, { agent, jar, signal, method = "GET", data }) {
  for (let hop = 0; hop <= 5; hop++) {
    const res = await axios({
      url,
      method,
      data,
      httpsAgent: agent,
      proxy: false,
      signal,
      timeout: 10000,
      maxRedirects: 0,
      maxContentLength: 5 * 1024 * 1024,
      responseType: "text",
      validateStatus: () => true,
      headers: {
        "User-Agent": UA,
        ...(jar.size && { Cookie: cookieHeader(jar) }),
        ...(method === "POST" && { "Content-Type": "application/x-www-form-urlencoded" }),
      },
    });
    if (res.status === 407) throw new AppError(401, "Wrong roll number or password.");
    storeCookies(jar, res.headers["set-cookie"]);

    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, url);
      if (next.protocol !== "https:" || next.hostname !== HOST) throw new AppError(502, "Workflow redirected somewhere unexpected.");
      url = next.href;
      method = "GET";
      data = undefined;
      continue;
    }
    if (res.status >= 500) throw new AppError(502, "Workflow is having issues right now. Try again later.");
    return cheerio.load(res.data || "");
  }
  throw new AppError(502, "Workflow redirected too many times.");
}

const isLoginPage = ($) => $('input[name="txtPassword"]').length > 0;

// End the Workflow session right away instead of letting it time out.
// Same as clicking "Sign Out": __doPostBack('ctl00$lnkSignOut','') posts the page's form back to itself.
// Best-effort: a failure here never affects the grades response.
async function signOut($, ctx) {
  try {
    const form = $("form").first();
    const params = new URLSearchParams();
    form.find('input[type="hidden"]').each((_, el) => {
      const name = $(el).attr("name");
      if (name) params.set(name, $(el).val() || "");
    });
    params.set("__EVENTTARGET", "ctl00$lnkSignOut");
    params.set("__EVENTARGUMENT", "");
    const action = new URL(form.attr("action") || GRADES_URL, GRADES_URL);
    if (action.protocol !== "https:" || action.hostname !== HOST) return;
    await fetchPage(action.href, {
      ...ctx,
      method: "POST",
      data: params.toString(),
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(5000)]),
    });
  } catch {
    // ignore: the session just times out on its own as before
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ error: "Forbidden" });
  if (!req.headers["content-type"]?.startsWith("application/json")) return res.status(415).json({ error: "Unsupported content type" });

  // creds live only in this function call: never logged, stored, or returned
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string" || !password || password.length > 128) {
    return res.status(400).json({ error: "Enter your roll number and password." });
  }
  const roll = username.trim().toLowerCase();
  if (!ROLL_RE.test(roll)) return res.status(400).json({ error: "That doesn't look like a roll number." });

  if (rateLimited("ip:" + clientIp(req), 10, 10 * 60_000) || rateLimited("user:" + roll, 5, 10 * 60_000)) {
    res.setHeader("Retry-After", "600");
    return res.status(429).json({ error: "Too many attempts. Wait 10 minutes and try again." });
  }

  // creds go to the IITM proxy as Proxy-Authorization, over TLS
  const agent = new HttpsProxyAgent(`https://${encodeURIComponent(roll)}:${encodeURIComponent(password)}@${PROXY}`);
  const jar = new Map();
  const signal = AbortSignal.timeout(25000);
  const ctx = { agent, jar, signal };

  try {
    // Step 1: login page (form state + captcha)
    const $ = await fetchPage(LOGIN_URL, ctx);
    const field = (name) => $(`input[name="${name}"]`).val() || "";
    // captcha is just plain text in a <span> in the html (ig they didnt care too much)
    const captcha = $("#Spncaptcha").text().trim();
    if (!captcha) throw new AppError(502, "Couldn't read the Workflow login page.");

    // Step 2: log in
    const params = new URLSearchParams({
      ScriptManager1_HiddenField: field("ScriptManager1_HiddenField"),
      __EVENTTARGET: "",
      __EVENTARGUMENT: "",
      __VIEWSTATE: field("__VIEWSTATE"),
      __VIEWSTATEGENERATOR: field("__VIEWSTATEGENERATOR"),
      __EVENTVALIDATION: field("__EVENTVALIDATION"),
      txtUserName: roll,
      PNReqE_ClientState: "",
      txtPassword: password,
      ValidatorCalloutExtender1_ClientState: "",
      HiddenCaptcha: captcha,
      txtCaptcha: captcha,
      vceCaptcha_ClientState: "",
      Login: "Login",
    });
    const $after = await fetchPage(LOGIN_URL, { ...ctx, method: "POST", data: params.toString() });
    if (isLoginPage($after)) throw new AppError(401, "Wrong roll number or password.");

    // Step 3: grades page
    const $g = await fetchPage(GRADES_URL, ctx);
    if (isLoginPage($g)) throw new AppError(502, "Workflow didn't keep the session. Try again.");
    const table = $g("#G_ctl00xMainContentxuwgCourseDetails");
    if (!table.length) throw new AppError(502, "Couldn't find the grades table (Workflow may have changed).");

    // Step 4: parse
    const grades = [];
    table.find("tbody tr").each((_, row) => {
      const cols = $g(row).find("td");
      if (cols.length < 8) return;
      const text = (i) => {
        const td = $g(cols[i]);
        const nobr = td.find("nobr");
        return (nobr.length ? nobr.text() : td.text()).replace(/ /g, " ").trim();
      };
      const courseNo = text(0);
      if (!courseNo) return;
      grades.push({
        courseNo,
        courseName: text(1),
        semester:   text(2),
        category:   text(3),
        type:       text(4),
        credit:     text(5),
        grade:      text(6).toUpperCase(),
        attendance: text(7),
      });
    });

    await signOut($g, ctx);

    // only parsed grade data goes back: no creds, no cookies, no session
    return res.status(200).json({ grades });
  } catch (err) {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    // log only the error kind, never the message (can contain request details)
    console.error("grades: upstream error", err?.code || err?.name || "unknown");
    const timedOut = err?.code === "ECONNABORTED" || err?.name === "TimeoutError" || err?.code === "ERR_CANCELED";
    return res.status(timedOut ? 504 : 502).json({
      error: timedOut ? "Workflow took too long to respond. Try again." : "Couldn't reach Workflow. Try again later.",
    });
  } finally {
    agent.destroy?.();
  }
}
