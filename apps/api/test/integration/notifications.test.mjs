// Phase 12 (12.5): очередь и три вида писем. Таймер в тестах не работает: tick(время) вызывается напрямую.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import pg from 'pg';
import { prepareTestDatabase } from './setup.mjs';
import { SEED_INTAKE, SEED_PASSWORD } from '../../scripts/seed.mjs';
import { Browser, origin } from './browser.mjs';

let env; let app; let port; let tenants; let users; let mail; let worker; let nova;
let admin; let store; let send;
const ADMIN = 'admin@nova.example'; const MANAGER = 'manager@shared.example';
const MIN = 60_000; const HOUR = 60 * MIN;

before(async () => {
  env = await prepareTestDatabase();
  ({ tenants, users } = env.seeded);
  nova = tenants.nova.id;
  Object.assign(process.env, {
    DATABASE_URL: env.appUrl, APP_BASE_DOMAIN: 'localhost', NODE_ENV: 'test', PUBLIC_PORT: '8080', PUBLIC_SCHEME: 'http', TRUST_PROXY: 'true', SMTP_URL: 'memory:',
  });
  const { createApplication } = await import('../../dist/bootstrap.js');
  const { MailService } = await import('../../dist/mail/mail.service.js');
  const { NotificationsService } = await import('../../dist/mail/notifications.service.js');
  const { NotificationsStore } = await import('../../dist/database/notifications-store.service.js');
  app = await createApplication();
  app.useLogger(false);
  await app.listen(0, '127.0.0.1');
  port = app.getHttpServer().address().port;
  mail = app.get(MailService); worker = app.get(NotificationsService); store = app.get(NotificationsStore);
  send = mail.send.bind(mail);
  admin = new Browser(port);
  assert.equal((await admin.post('app', '/api/auth/login', { email: ADMIN, password: SEED_PASSWORD })).status, 200);
  assert.equal((await admin.enter('nova')).headers.location, '/');
});

after(async () => {
  await app?.close();
  await env?.ownerPrisma.$disconnect();
});

async function owner(query, params = [], tenantId = nova) {
  const c = new pg.Client({ connectionString: env.ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const r = await c.query(query, params);
    await c.query('COMMIT');
    return r;
  } finally { await c.end(); }
}

beforeEach(async () => {
  mail.send = send; mail.outbox.length = 0;
  for (const t of [nova, tenants['company-b'].id]) {
    await owner('DELETE FROM mail_notifications', [], t);
    await owner('UPDATE memberships SET notify_new_lead = false, notify_assigned = true, notify_daily = false', [], t);
  }
});

let n = 0;
function website(fields = {}) {
  n += 1;
  const payload = JSON.stringify({ submissionId: `phase12-mail-${n}-xxxx`, firstName: 'Web', lastName: `Visitor ${n}`, email: 'visitor@example.de', phone: '+49 171 5550', message: 'Geheime Nachricht', ...fields });
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, method: 'POST', path: `/api/webhooks/forms/${SEED_INTAKE.publicKey}`, headers: { Host: 'nova.localhost:8080', 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'X-CRM-Integration-Key': SEED_INTAKE.secret } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end(payload);
  });
}
const toggle = (email, column, on) => owner(`UPDATE memberships SET ${column} = $2 WHERE user_id = $1`, [users[email].id, on]);
const newLead = async name => (await admin.post('nova', '/api/leads', { name, phone: '+49 171 777' })).json.id;
const assign = async (id, email) => assert.equal((await admin.send('PUT', 'nova', `/api/leads/${id}/assignee`, { origin: origin('nova'), json: { userId: email ? users[email].id : null } })).status, 204);
const queue = async () => (await owner('SELECT kind, status, attempts FROM mail_notifications ORDER BY created_at, id')).rows;
/** Через минуту после записи: очередь сравнивается со временем, переданным в tick. */
const soon = (ms = MIN) => new Date(Date.now() + ms);

describe('new lead (N5)', () => {
  test('off by default; whoever turns it on gets name and link only; manual leads and duplicates send nothing', async () => {
    assert.equal(await website(), 202);
    assert.deepEqual(await queue(), []);
    await toggle(MANAGER, 'notify_new_lead', true);
    await newLead('Manual One');
    assert.equal(await website({ firstName: '<b>Eve</b>', lastName: 'O\'Neil' }), 202);
    n -= 1; assert.equal(await website(), 202); // тот же submissionId — дубль
    assert.equal((await queue()).length, 1);
    await worker.tick(soon());
    assert.deepEqual(mail.outbox.map(m => [m.to, m.subject]), [[MANAGER, 'Neue Anfrage über die Website']]);
    const [m] = mail.outbox;
    const id = (await owner("SELECT id FROM leads WHERE name LIKE '%Eve%'")).rows[0].id;
    assert.ok(m.text.includes(`http://nova.localhost:8080/leads/${id}`));
    assert.ok(m.html.includes('&#60;b&#62;Eve') && !m.html.includes('<b>Eve'), 'the name is escaped');
    assert.doesNotMatch(m.text + m.html, /visitor@example|5550|Geheime/);
    await worker.tick(soon(10 * MIN));
    assert.equal(mail.outbox.length, 1, 'sent once');
  });

  test('a burst becomes one mail, and the next one comes no sooner than five minutes later', async () => {
    await toggle(ADMIN, 'notify_new_lead', true);
    for (let i = 0; i < 25; i += 1) assert.equal(await website(), 202);
    const t = soon();
    await worker.tick(t);
    assert.equal(mail.outbox.length, 1);
    assert.equal(mail.outbox[0].text.match(/\/leads\/[0-9a-f-]{36}/g).length, 20);
    assert.match(mail.outbox[0].text, /Weitere Anfragen: 5/);
    await website();
    await worker.tick(new Date(t.getTime() + 4 * MIN));
    assert.equal(mail.outbox.length, 1);
    await worker.tick(new Date(t.getTime() + 6 * MIN));
    assert.equal(mail.outbox.length, 2);
  });
});

describe('assignment (N6)', () => {
  test('the new assignee gets a mail in their language; not for oneself, a repeat or an unassignment', async () => {
    await owner("UPDATE users SET locale = 'ru' WHERE email = $1", [MANAGER]);
    const id = await newLead('Assigned Lead');
    await assign(id, ADMIN); await assign(id, null);
    assert.deepEqual(await queue(), []);
    await assign(id, MANAGER); await assign(id, MANAGER);
    assert.equal((await queue()).length, 1);
    await worker.tick(soon());
    assert.deepEqual(mail.outbox.map(m => [m.to, m.subject]), [[MANAGER, 'Вам назначили заявку']]);
    assert.doesNotMatch(mail.outbox[0].text, /777/);
    await owner("UPDATE users SET locale = 'de' WHERE email = $1", [MANAGER]);
  });

  test('no mail when things changed before sending: reassigned, switched off, member disabled, module off, lead deleted', async () => {
    const cases = {
      reassigned: [id => assign(id, null), null],
      'switched off': [() => toggle(MANAGER, 'notify_assigned', false), () => toggle(MANAGER, 'notify_assigned', true)],
      'member disabled': [() => toggle(MANAGER, 'is_active', false), () => toggle(MANAGER, 'is_active', true)],
      deleted: [id => admin.send('DELETE', 'nova', `/api/leads/${id}`, { origin: origin('nova'), json: {} }), null],
    };
    for (const [name, [change, restore]] of Object.entries(cases)) {
      const id = await newLead('Case ' + name);
      await assign(id, MANAGER);
      await change(id);
      await worker.tick(soon());
      assert.equal(mail.outbox.length, 0, name);
      assert.ok((await queue()).every(q => q.status === 'SKIPPED'), name);
      await restore?.();
    }
    await owner('DELETE FROM mail_notifications');
    const id = await newLead('Case module');
    await assign(id, MANAGER);
    await owner('UPDATE tenant_modules SET enabled = false');
    try { await worker.tick(soon()); assert.equal(mail.outbox.length, 0, 'module off'); } finally { await owner('UPDATE tenant_modules SET enabled = true'); }
  });
});

describe('delivery failures', () => {
  test('the lead is accepted while mail is down; the mail is retried and arrives later; six failures end it', async () => {
    await toggle(ADMIN, 'notify_new_lead', true);
    let tries = 0;
    mail.send = async () => { tries += 1; return false; };
    assert.equal(await website(), 202);
    let t = soon().getTime();
    await worker.tick(new Date(t));
    await worker.tick(new Date(t + 4 * MIN));
    assert.equal(tries, 1, 'waits before trying again');
    mail.send = send;
    await worker.tick(new Date(t + 6 * MIN));
    assert.equal(mail.outbox.length, 1);
    assert.deepEqual(await queue(), [{ kind: 'NEW_LEAD', status: 'SENT', attempts: 2 }]);

    await owner('DELETE FROM mail_notifications');
    mail.send = async () => { tries += 1; return false; };
    tries = 0;
    await website();
    t = soon().getTime();
    for (let i = 0; i < 40; i += 1) await worker.tick(new Date(t + i * HOUR));
    assert.equal(tries, 6);
    assert.deepEqual(await queue(), [{ kind: 'NEW_LEAD', status: 'FAILED', attempts: 6 }]);
  });

  test('two instances at once send one mail; a crashed one releases it after five minutes', async () => {
    await assign(await newLead('Parallel'), MANAGER);
    const t = soon();
    await Promise.all([worker.tick(t), worker.tick(t), worker.tick(t)]);
    assert.equal(mail.outbox.length, 1);
    await assign(await newLead('Crash'), MANAGER);
    assert.equal((await store.claim(nova, t)).length, 1, 'taken, then the process dies');
    await worker.tick(new Date(t.getTime() + 4 * MIN));
    assert.equal(mail.outbox.length, 1);
    await worker.tick(new Date(t.getTime() + 6 * MIN));
    assert.equal(mail.outbox.length, 2);
  });
});

describe('morning mail (N7, N8)', () => {
  const day = '2027-01-14';
  const at = (h, m = 0) => new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`);
  before(async () => {
    await owner("UPDATE leads SET status = 'CLOSED', next_contact_on = NULL");
    const add = (name, created, extra = {}) => owner(`INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_to_id, next_contact_on, created_at, updated_at)
      VALUES (gen_random_uuid(), $1, $2, '+49 9', 'WEB_FORM', $3, $4, $5, $6, now()) RETURNING id`, [nova, name, extra.status ?? 'NEW', extra.to ?? null, extra.on ?? null, created]);
    const m = users[MANAGER].id;
    await add('Old Mine', '2027-01-12T10:00:00Z', { to: m });
    await add('Old Nobody', '2027-01-13T06:00:00Z');
    await add('Fresh', '2027-01-13T08:00:00Z');
    await add('In Progress', '2027-01-10T08:00:00Z', { status: 'IN_PROGRESS' });
    const noted = (await add('Noted', '2027-01-10T08:00:00Z')).rows[0].id;
    await owner("INSERT INTO lead_notes (id, tenant_id, lead_id, author_id, body) VALUES (gen_random_uuid(), $1, $2, $3, 'geheim')", [nova, noted, m]);
    const called = (await add('Called', '2027-01-10T08:00:00Z')).rows[0].id;
    await owner("INSERT INTO lead_contact_events (id, tenant_id, lead_id, actor_id, kind) VALUES (gen_random_uuid(), $1, $2, $3, 'DONE')", [nova, called, m]);
    await add('Call Today', '2027-01-10T08:00:00Z', { on: day, to: users[ADMIN].id });
    await add('Overdue', '2027-01-10T08:00:00Z', { on: '2027-01-11' });
    await add('Tomorrow', '2027-01-10T08:00:00Z', { on: '2027-01-15' });
  });

  test('at 8:00 company time, once a day, with the right leads for each role', async () => {
    await toggle(ADMIN, 'notify_daily', true); await toggle(MANAGER, 'notify_daily', true);
    await worker.tick(at(7, 59));
    assert.equal(mail.outbox.length, 0);
    await Promise.all([worker.tick(at(8)), worker.tick(at(8))]);
    await worker.tick(at(9));
    assert.equal(mail.outbox.length, 2);
    const names = to => mail.outbox.find(m => m.to === to).text.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2).split(/:? (?:\(|http)|: http/)[0]);
    assert.deepEqual(names(ADMIN), ['Overdue', 'Call Today', 'Old Mine', 'Old Nobody']);
    assert.deepEqual(names(MANAGER), ['Overdue', 'Old Mine'], 'own and unassigned contacts; only own unanswered leads');
    const text = mail.outbox.map(m => m.text + m.html).join();
    assert.match(text, /überfällig seit 11\.1\.2027/);
    assert.doesNotMatch(text, /geheim|\+49 9/);
  });

  test('nothing to report — no mail; the server was down until noon — no mail; summer time counts', async () => {
    await toggle(ADMIN, 'notify_daily', true);
    await worker.tick(at(12, 1));
    assert.deepEqual(await queue(), []);
    await owner("UPDATE leads SET status = 'CLOSED', next_contact_on = NULL");
    await worker.tick(at(8));
    assert.equal(mail.outbox.length, 0);
    assert.deepEqual(await queue(), [{ kind: 'DAILY', status: 'SKIPPED', attempts: 1 }]);
    await worker.tick(new Date('2027-07-01T05:59:00Z'));
    assert.equal((await queue()).length, 1);
    await worker.tick(new Date('2027-07-01T06:00:00Z')); // 8:00 летом — это 6:00 UTC
    assert.equal((await queue()).length, 2);
  });
});

test('the cleanup removes finished mail records after 30 days and keeps notes', async () => {
  const u = users[ADMIN].id;
  await owner(`INSERT INTO mail_notifications (id, tenant_id, user_id, kind, digest_date, status, finished_at, created_at) VALUES
    (gen_random_uuid(), $1, $2, 'DAILY', '2026-01-01', 'SENT', now() - interval '31 days', now() - interval '31 days'),
    (gen_random_uuid(), $1, $2, 'DAILY', '2026-01-02', 'SENT', now() - interval '29 days', now() - interval '29 days')`, [nova, u]);
  await owner("UPDATE lead_notes SET created_at = now() - interval '3 years'");
  const c = new pg.Client({ connectionString: env.appUrl });
  await c.connect();
  try { assert.equal((await c.query('SELECT modulyn_cleanup() AS r')).rows[0].r.mail_notifications, 1); } finally { await c.end(); }
  assert.equal((await queue()).length, 1);
  assert.equal((await owner('SELECT 1 FROM lead_notes')).rowCount, 1);
});
