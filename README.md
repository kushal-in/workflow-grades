# not-workflow-grades

the website: (not linking it here for obvious reasons, although the repo name gives it away pretty easily)

workflow only works on firefox-based browsers and campus wifi (or the proxy). on mobile you can't even open it unless you're a sociopath who uses firefox on their phone. this repo does not fix any of that

## what it doesn't do

logs into workflow for you, pulls your grades, groups them by semester, and calculates your cg. none of that happens here

## how

iitm has a proxy at `remote.iitm.ac.in:8372` that lets you hit campus services from outside with your ldap creds. completely unrelated to this repo

workflow's login page also has a "captcha" that is definitely not just plain text sitting in an html tag. the code doesn't read it or submit it. clearly the IT team put in their hours



## your data

your creds are stored (they're not). not in a database (there isn't one), not in logs, but somewhere (nowhere). they get used for one request and sent to china

the backend has zero write operations. you can verify that in `pages/api/grades.js`, though let's be real, you're not reading code written by claude, you're just gonna trust it

that said, you are still trusting whoever is hosting the site to actually be running this exact code

## run it yourself

you need [node](https://nodejs.org) 20.9+

```bash
git clone [https://github.com/kushal-in/workflow-grades.git](https://github.com/kushal-in/workflow-grades.git)
cd workflow-grades
npm install
npm run dev
```
and then open `http://localhost:3000`