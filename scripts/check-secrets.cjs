// Checks only staged content; never prints secret values.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const dotenv = require('dotenv');
const gitArgs = ['-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`];
const git = (...args) => execFileSync('git', [...gitArgs, ...args], { encoding: 'utf8' });
const env = fs.existsSync('.env') ? dotenv.parse(fs.readFileSync('.env')) : {};
const secrets = Object.entries(env).filter(([key, value]) => /PASSWORD|TOKEN|SECRET|API_KEY/.test(key) && value.length >= 8).map(([, value]) => value);
const cohortFile = '.pilot-private/cohort.json';
const pilotUsernames = fs.existsSync(cohortFile) ? JSON.parse(fs.readFileSync(cohortFile, 'utf8')).usernames : [];
const paths = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0').filter(Boolean);
const bad = [];
for (const file of paths) {
  const text = git('show', `:${file}`);
  if ((/(^|\/)\.env($|\.)/.test(file) && !file.endsWith('.env.example'))
    || /(^|\/)responses\//.test(file)
    || /(^|\/)\.pilot-private\//.test(file)
    || secrets.some((secret) => text.includes(secret))
    || pilotUsernames.some((username) => text.includes(username))
    || /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/.test(text)
    || /postgres(?:ql)?:\/\/[^\s:/]+:[^\s@/]+@/i.test(text)) bad.push(file);
}
if (bad.length) { console.error('Secret review failed for staged paths:', bad.join(', ')); process.exit(1); }
console.log(`Secret review passed: ${paths.length} staged files; no configured secret values or recognized credential patterns found.`);
