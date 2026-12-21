#!/usr/bin/env node
// Émet un code de licence ANNUEL (élèves et enseignants illimités) pour
// l'établissement dont l'ADMINISTRATEUR a l'adresse e-mail donnée, enregistre
// le règlement reçu et envoie le code à cette adresse.
//
//   npm run license:issue -- --email admin@ecole.mg --amount 600000 --method MOBILE_MONEY \
//     [--reference MP2412…] [--paid-at 2026-12-21] [--tenant <id> si ambigu] [--no-mail]
//
// Méthodes : MOBILE_MONEY, BANK_TRANSFER, CASH, CHEQUE, OTHER.
// Licence offerte (sans règlement) : --free à la place de --amount / --method.
// Lit DATABASE_URL et SMTP_* (cf. src/common/mail/mail.service.ts) dans
// l'environnement ou ./.env. Sans SMTP, le code est seulement affiché.
import pg from 'pg';
import nodemailer from 'nodemailer';
import { readFileSync, existsSync } from 'node:fs';
import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const METHODS = {
  MOBILE_MONEY: 'mobile money',
  BANK_TRANSFER: 'virement',
  CASH: 'espèces',
  CHEQUE: 'chèque',
  OTHER: 'autre',
};

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] === undefined || arr[i + 1].startsWith('--') ? 'true' : arr[i + 1]]);
    return acc;
  }, []),
);

function fail(message) {
  console.error(message);
  process.exit(1);
}

const USAGE =
  'Usage : npm run license:issue -- --email <adresse de l’administrateur> ' +
  '--amount <ariary> --method <MOBILE_MONEY|BANK_TRANSFER|CASH|CHEQUE|OTHER> ' +
  '[--reference <n° de transaction>] [--paid-at AAAA-MM-JJ] [--tenant <id>] [--no-mail] ' +
  '| --free (licence offerte)';
if (!args.email) fail(USAGE);

// Le règlement est exigé : c'est l'historique affiché à l'école sur sa page Licence.
let payment = null;
if (args.free !== 'true') {
  const amount = Number(args.amount);
  if (!Number.isInteger(amount) || amount <= 0) fail(`--amount : montant en ariary, entier positif.\n${USAGE}`);
  const method = String(args.method ?? '').toUpperCase();
  if (!(method in METHODS)) fail(`--method : ${Object.keys(METHODS).join(', ')}.\n${USAGE}`);
  const paidAt = args['paid-at'] ? new Date(args['paid-at']) : new Date();
  if (Number.isNaN(paidAt.getTime())) fail('--paid-at : date au format AAAA-MM-JJ.');
  payment = { amount, method, paidAt, reference: args.reference && args.reference !== 'true' ? args.reference : null };
}

const envFile = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const env = (name) => process.env[name] || new RegExp(`^${name}="?([^"\\n]+)"?`, 'm').exec(envFile)?.[1];
const dbUrl = env('DATABASE_URL');
if (!dbUrl) fail('DATABASE_URL introuvable (env ou .env)');

const randomId = (prefix, n) => prefix + Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('').toLowerCase();

const client = new pg.Client({ connectionString: dbUrl.replace(/\?schema=public$/, '') });
await client.connect();
let issued;
try {
  const email = args.email.trim().toLowerCase();
  // Seul un administrateur reçoit un code : c'est lui qui l'active.
  const { rows } = await client.query(
    `SELECT t.id, t.name FROM users u JOIN tenants t ON t.id = u."tenantId"
     WHERE lower(u.email) = $1 AND u.role = 'ADMIN' ORDER BY u."createdAt"`, [email]);
  if (rows.length === 0) fail(`Aucun administrateur avec l’adresse ${email}`);
  if (rows.length > 1 && !args.tenant) {
    console.error(`Adresse administratrice de ${rows.length} établissements — précisez --tenant <id> :`);
    for (const r of rows) console.error(`  ${r.id}  ${r.name}`);
    process.exit(1);
  }
  const tenant = args.tenant ? rows.find((r) => r.id === args.tenant) : rows[0];
  if (!tenant) fail('Identifiant --tenant introuvable pour cette adresse');

  const code = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const expires = new Date(); expires.setFullYear(expires.getFullYear() + 1);
  const licenseId = randomId('lic_', 20);

  await client.query('BEGIN');
  await client.query(
    `INSERT INTO licenses (id, code, "tenantId", email, "expiresAt") VALUES ($1, $2, $3, $4, $5)`,
    [licenseId, code, tenant.id, email, expires]);
  if (payment) {
    await client.query(
      `INSERT INTO license_payments (id, "licenseId", amount, method, "paidAt", reference) VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomId('pay_', 20), licenseId, payment.amount, payment.method, payment.paidAt, payment.reference]);
  }
  await client.query('COMMIT');
  issued = { tenant, email, code: code.match(/.{4}/g).join('-'), expires };
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  throw err;
} finally {
  await client.end();
}

const until = issued.expires.toLocaleDateString('fr-FR');
console.log(`\nLicence annuelle — ${issued.tenant.name} (${issued.email}) — valable jusqu'au ${until}`);
if (payment) {
  console.log(`Règlement : ${payment.amount.toLocaleString('fr-FR')} Ar, ${METHODS[payment.method]}` +
    `${payment.reference ? `, réf. ${payment.reference}` : ''}, le ${payment.paidAt.toLocaleDateString('fr-FR')}`);
} else {
  console.log('Licence offerte : aucun règlement enregistré.');
}
console.log(`\n    ${issued.code}\n`);

if (args['no-mail'] === 'true') process.exit(0);

const host = env('SMTP_HOST');
const user = env('SMTP_USER');
if (!host || !user) {
  console.log('SMTP non configuré : code non envoyé par e-mail, transmettez-le vous-même.');
  process.exit(0);
}
const transporter = nodemailer.createTransport({
  host,
  port: Number(env('SMTP_PORT') || 587),
  secure: env('SMTP_SECURE') === 'true',
  auth: { user, pass: env('SMTP_PASS') },
});
const text = [
  'Bonjour,',
  '',
  `Voici le code de licence de ${issued.tenant.name}, valable jusqu'au ${until} :`,
  '',
  `    ${issued.code}`,
  '',
  'Pour l’activer : dans Sekoliko, ouvrez Paramètres > Licence, saisissez le code puis cliquez sur « Activer ».',
  'L’activation demande une connexion internet, une seule fois.',
  '',
  'Merci de votre confiance,',
  'L’équipe Sekoliko',
].join('\n');
try {
  await transporter.sendMail({
    from: env('MAIL_FROM') || user,
    to: issued.email,
    subject: `Votre code de licence Sekoliko — ${issued.tenant.name}`,
    text,
  });
  console.log(`Code envoyé par e-mail à ${issued.email}.`);
} catch (err) {
  // La licence est déjà enregistrée : on ne la réémet pas, on prévient.
  console.error(`Envoi de l’e-mail échoué (${err.message}) : transmettez le code vous-même.`);
  process.exit(2);
}
