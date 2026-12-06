#!/usr/bin/env node
/**
 * Publishes firestore.rules to a named Firestore database through the Firebase Rules
 * REST API — the same two calls `firebase deploy --only firestore:rules` makes:
 *   1. POST  projects/{p}/rulesets                         (compiles + stores the rules)
 *   2. PATCH projects/{p}/releases/cloud.firestore/{db}   (points the database at them;
 *      created on first use)
 * Needs only the "Firebase Rules Admin" role on the service account.
 *
 * Env: FIREBASE_SERVICE_ACCOUNT (JSON) or GOOGLE_APPLICATION_CREDENTIALS (file path),
 *      FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID, RULES_FILE (default firestore.rules).
 * Optional: RULES_API_BASE / OAUTH_TOKEN_URL (tests only).
 */
import { createSign } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';

const PROJECT = process.env.FIREBASE_PROJECT_ID;
const DATABASE = process.env.FIRESTORE_DATABASE_ID || '(default)';
const RULES_FILE = process.env.RULES_FILE || 'firestore.rules';
const API = (process.env.RULES_API_BASE || 'https://firebaserules.googleapis.com').replace(/\/$/, '');
const TOKEN_URL = process.env.OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';

const summary = (md) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
};
const fail = (lines) => {
  const text = Array.isArray(lines) ? lines.join('\n') : lines;
  console.error(`::error::${text.split('\n')[0]}`);
  console.error(text);
  summary(`### ما انتشرت القواعد ❌\n\n${text.replace(/\n/g, '\n\n')}`);
  process.exit(1);
};

function loadServiceAccount() {
  let raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    raw = readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8');
  }
  if (!raw) fail('السر FIREBASE_SERVICE_ACCOUNT فاضي أو مو موجود بإعدادات الريبو (Settings ← Secrets and variables ← Actions).');
  try {
    const sa = JSON.parse(raw);
    if (!sa.client_email || !sa.private_key) throw new Error('fields');
    return sa;
  } catch {
    return fail('السر FIREBASE_SERVICE_ACCOUNT مو JSON صحيح لحساب خدمة (لازم فيه client_email و private_key). انسخ ملف المفتاح كامل كما هو.');
  }
}

const b64url = (s) => Buffer.from(s).toString('base64url');

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/firebase',
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${signer.sign(sa.private_key).toString('base64url')}`;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    fail([
      `ما قدرنا ندخل بحساب الخدمة ${sa.client_email} (HTTP ${res.status}: ${body.error_description || body.error || ''}).`,
      'غالباً المفتاح انحذف أو انتهى: Google Cloud Console ← IAM & Admin ← Service Accounts ← الحساب ← Keys ← Add key ← JSON، وحط الملف الجديد بالسر FIREBASE_SERVICE_ACCOUNT.',
    ]);
  }
  return body.access_token;
}

function explainHttp(status, body, sa, step) {
  const msg = body?.error?.message || JSON.stringify(body).slice(0, 400);
  const iam = `https://console.cloud.google.com/iam-admin/iam?project=${PROJECT}`;
  const lines = [`فشل ${step} (HTTP ${status}): ${msg}`];
  if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED|API has not been/i.test(msg)) {
    lines.push(
      'السبب: واجهة Firebase Rules API مو مفعّلة بالمشروع.',
      `الحل: افتح https://console.cloud.google.com/apis/library/firebaserules.googleapis.com?project=${PROJECT} واضغط Enable، وبعدين شغّل الـ Action مرة ثانية.`
    );
  } else if (status === 403) {
    lines.push(
      `السبب: حساب الخدمة ${sa.client_email} ما عنده صلاحية نشر القواعد.`,
      'الصلاحية الناقصة: Firebase Rules Admin (roles/firebaserules.admin).',
      `الحل من الجوال: افتح ${iam}`,
      `← Grant access ← بخانة New principals حط ${sa.client_email}`,
      '← Select a role ← اكتب "Firebase Rules Admin" واختره ← Save، وبعدين شغّل الـ Action مرة ثانية (Actions ← Deploy Firestore rules ← Run workflow).'
    );
  } else if (status === 404) {
    lines.push(`تأكد إن المشروع ${PROJECT} موجود وإن قاعدة البيانات ${DATABASE} موجودة فيه.`);
  } else if (status === 400 && step.includes('ruleset')) {
    lines.push('القواعد فيها خطأ ما يتجمّع (compile error) — شوف التفاصيل فوق.');
  }
  return lines;
}

async function call(token, method, path, payload) {
  const res = await fetch(`${API}/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

const sa = loadServiceAccount();
if (!PROJECT) fail('FIREBASE_PROJECT_ID مو محدد.');
if (sa.project_id && sa.project_id !== PROJECT) {
  console.log(`ℹ️ حساب الخدمة من مشروع ${sa.project_id} والنشر على ${PROJECT}، لازم يكون له صلاحية على ${PROJECT}.`);
}
const content = readFileSync(RULES_FILE, 'utf8');
console.log(`ننشر ${RULES_FILE} (${content.length} حرف) على المشروع ${PROJECT}، قاعدة البيانات ${DATABASE}، بحساب ${sa.client_email}`);

const token = await accessToken(sa);

// 1) Ruleset (also compiles: syntax errors come back as issues).
const rs = await call(token, 'POST', `projects/${PROJECT}/rulesets`, {
  source: { files: [{ name: 'firestore.rules', content }] },
});
if (!rs.ok) {
  for (const i of rs.body?.error?.details?.flatMap?.((d) => d.issues || d.violations || []) || []) {
    console.error(`  ${i.sourcePosition?.line ?? ''}:${i.sourcePosition?.column ?? ''} ${i.description || JSON.stringify(i)}`);
  }
  fail(explainHttp(rs.status, rs.body, sa, 'إنشاء الـ ruleset'));
}
const rulesetName = rs.body.name;
console.log(`✓ ruleset: ${rulesetName}`);

// 2) Release for the named database: update, or create the first time.
const releaseId = DATABASE === '(default)' ? 'cloud.firestore' : `cloud.firestore/${DATABASE}`;
const releaseName = `projects/${PROJECT}/releases/${releaseId}`;
let rel = await call(token, 'PATCH', releaseName, { release: { name: releaseName, rulesetName } });
if (rel.status === 404) {
  console.log('ما فيه release سابق لهالقاعدة، ننشئه…');
  rel = await call(token, 'POST', `projects/${PROJECT}/releases`, { name: releaseName, rulesetName });
}
if (!rel.ok) fail(explainHttp(rel.status, rel.body, sa, 'ربط القواعد بقاعدة البيانات (release)'));

// 3) Read it back.
const check = await call(token, 'GET', releaseName);
if (!check.ok || check.body.rulesetName !== rulesetName) {
  fail(explainHttp(check.status, check.body, sa, 'التأكد من النشر'));
}

const at = new Date();
const baghdad = new Intl.DateTimeFormat('ar-IQ', {
  timeZone: 'Asia/Baghdad',
  dateStyle: 'full',
  timeStyle: 'medium',
}).format(at);
console.log(`✅ انتشرت القواعد: ${releaseName} ← ${rulesetName} (${at.toISOString()})`);
summary(
  [
    '## انتشرت القواعد ✅',
    '',
    `- **الوقت:** ${baghdad} (بغداد) — \`${at.toISOString()}\``,
    `- **المشروع:** \`${PROJECT}\``,
    `- **قاعدة البيانات:** \`${DATABASE}\``,
    `- **Ruleset:** \`${rulesetName}\``,
  ].join('\n')
);
