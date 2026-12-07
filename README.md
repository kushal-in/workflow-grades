# workflow-grades

Workflow (IITM's student portal) only works on Firefox and only on campus WiFi (or proxy). On mobile it's basically unusable (unless you are a sociopath and have firefox). This fixes that.

## what it does

Logs into Workflow on your behalf and shows your grades, grouped by semester with CG calculated, on any browser, from anywhere.

## how

IITM has a proxy at `remote.iitm.ac.in:8372` that lets you reach campus services from outside. Your LDAP credentials authenticate with it, same ones you use to login.

The login form has a "captcha" that's just plain text sitting in an HTML tag, so the code reads it and submits it automatically. I guess the IT team didnt feel like it

After login, the grades page HTML gets fetched and parsed to pull out the table.

## the important bit

Your credentials are never stored. Not in a database (there isn't one), not in logs, not anywhere. They're used for one request and that's it. The backend has zero write operations — you can read it yourself in `pages/api/grades.js`.

That said, you're trusting whoever runs the deployment to be running this exact code. Only use an instance run by someone you trust, or run your own.

## security

- security headers (CSP, HSTS, no framing, etc.) in `next.config.js`
- only same-origin JSON POSTs are accepted, body capped at 2kb, roll number format checked
- redirects are followed manually and only within `workflow.iitm.ac.in` over https; all requests time out
- errors sent to the browser are generic; only the error type is logged, never the message
- fonts are self-hosted, so no third-party requests from the page
- function region pinned to Mumbai (`vercel.json`) so credentials don't travel abroad

### rate limiting (do this once in the Vercel dashboard)

The API has a small in-memory limiter, but serverless instances come and go, so the real limit is a Vercel WAF rule:

Project → Firewall → Configure → New Rule:
- **If** Request Path equals `/api/grades`
- **Then** Rate Limit, Fixed Window, 10 minutes, 10 requests, key: IP, action: Too Many Requests (429)

Hobby allows one rate-limit rule, which is all this needs.

## run it locally

```bash
npm install
npm run dev
```