// Phase 12 (12.2, 12.3, 12.6): заметки, дата следующего контакта, «На сегодня», переключатели писем, возврат на заявку после входа.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { prepareTestDatabase } from './setup.mjs';
import { SEED_PASSWORD } from '../../scripts/seed.mjs';
import { Browser, origin } from './browser.mjs';

let env; let app; let port; let tenants; let users;
let admin; let manager; let bAdmin;

before(async () => {
  env = await prepareTestDatabase();
  ({ tenants, users } = env.seeded);
  Object.assign(process.env, {
    DATABASE_URL: env.appUrl, APP_BASE_DOMAIN: 'localhost', NODE_ENV: 'test', PUBLIC_PORT: '8080', PUBLIC_SCHEME: 'http', TRUST_PROXY: 'true', SMTP_URL: 'memory:',
  });
  const { createApplication } = await import('../../dist/bootstrap.js');
  app = await createApplication();
  app.useLogger(false);
  await app.listen(0, '127.0.0.1');
  port = app.getHttpServer().address().port;
  admin = await member('admin@nova.example', 'nova');
  manager = await member('manager@shared.example', 'nova');
  bAdmin = await member('admin@company-b.example', 'company-b');
});

after(async () => {
  await app?.close();
  await env?.ownerPrisma.$disconnect();
});

async function member(email, slug) {
  const b = new Browser(port);
  assert.equal((await b.post('app', '/api/auth/login', { email, password: SEED_PASSWORD })).status, 200);
  assert.equal((await b.enter(slug)).headers.location, '/');
  return b;
}

async function owner(query, params = [], tenantId) {
  const c = new pg.Client({ connectionString: env.ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    if (tenantId) await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const r = await c.query(query, params);
    await c.query('COMMIT');
    return r;
  } finally { await c.end(); }
}

const list = (b, query = '', slug = 'nova') => b.get(slug, '/api/leads' + (query ? '?' + query : ''));
const MANAGER = () => users['manager@shared.example'].id;
const put = (b, path, json, slug = 'nova') => b.send('PUT', slug, path, { origin: origin(slug), json });
const del = (b, path, slug = 'nova') => b.send('DELETE', slug, path, { origin: origin(slug), json: {} });
const card = async (id, b = admin) => (await b.get('nova', `/api/leads/${id}`)).json;
const leadId = async name => (await list(admin, 'q=' + encodeURIComponent(name))).json.items[0].id;
const berlinDay = (offset = 0) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(Date.now() + offset * 86_400_000));

describe('12.3 notes', () => {
  test('both roles write and read notes; author and admin delete; the audit keeps no text', async () => {
    const id = await leadId('Nova Lead 1');
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: '  Angerufen,\nmeldet sich Donnerstag 👍 ' })).status, 204);
    assert.equal((await admin.post('nova', `/api/leads/${id}/notes`, { body: 'Zweite Notiz' })).status, 204);
    const forManager = (await card(id, manager)).notes;
    assert.deepEqual(forManager.map(n => [n.body, n.author.name, n.canDelete]), [['Zweite Notiz', 'Nova Admin', false], ['Angerufen,\nmeldet sich Donnerstag 👍', 'Shared Manager', true]]);
    assert.ok((await card(id)).notes.every(n => n.canDelete), 'the admin may delete any note');
    assert.ok(!JSON.stringify((await list(manager)).json).includes('Zweite Notiz'), 'notes only in the card');

    assert.equal((await del(manager, `/api/leads/${id}/notes/${forManager[0].id}`)).status, 403);
    const other = await leadId('Nova Lead 2');
    assert.equal((await del(admin, `/api/leads/${other}/notes/${forManager[0].id}`)).status, 404, 'note of another lead');
    assert.equal((await del(bAdmin, `/api/leads/${id}/notes/${forManager[0].id}`, 'company-b')).status, 404, 'other company');
    assert.equal((await del(manager, `/api/leads/${id}/notes/${forManager[1].id}`)).status, 204);
    assert.equal((await del(admin, `/api/leads/${id}/notes/${forManager[0].id}`)).status, 204);
    assert.equal((await del(admin, `/api/leads/${id}/notes/${forManager[0].id}`)).status, 404, 'twice');
    assert.deepEqual((await card(id)).notes, []);
    const audit = (await owner("SELECT * FROM tenant_audit_logs WHERE action = 'lead.note_deleted'", [], tenants.nova.id)).rows;
    assert.equal(audit.length, 2);
    assert.doesNotMatch(JSON.stringify(audit), /Angerufen|Zweite/);
  });

  test('bad notes are refused; foreign leads are not found; length counts characters', async () => {
    const id = await leadId('Nova Lead 1');
    for (const body of [{}, { body: '   ' }, { body: 5 }, { body: 'x'.repeat(2001) }, { body: 'a\0b' }]) {
      assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, body)).status, 400, JSON.stringify(body).slice(0, 40));
    }
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: '👍'.repeat(2000) })).status, 204);
    await del(admin, `/api/leads/${id}/notes/${(await card(id)).notes[0].id}`);
    const foreign = (await list(bAdmin, '', 'company-b')).json.items[0].id;
    assert.equal((await manager.post('nova', `/api/leads/${foreign}/notes`, { body: 'x' })).status, 404);
    assert.equal((await put(manager, `/api/leads/${foreign}/next-contact`, { date: null })).status, 404);
    assert.equal((await manager.post('nova', '/api/leads/nope/notes', { body: 'x' })).status, 404);
  });

  test('note and date are saved together or not at all', async () => {
    const id = await leadId('Nova Lead 1');
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'bad date', nextContactOn: '2020-01-01' })).status, 400);
    assert.deepEqual([(await card(id)).notes.length, (await card(id)).nextContactOn], [0, null]);
    const day = berlinDay(2);
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'gut', nextContactOn: day })).status, 204);
    assert.deepEqual([(await card(id)).notes.length, (await card(id)).nextContactOn], [1, day]);
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'ohne Datum' })).status, 204);
    assert.equal((await card(id)).nextContactOn, day, 'a note without a date does not touch it');
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'fertig', nextContactOn: null })).status, 204);
    assert.equal((await card(id)).nextContactOn, null);
  });

  test('the database itself: no edits of notes, no access without or with a foreign company context', async () => {
    const c = new pg.Client({ connectionString: env.appUrl });
    await c.connect();
    try {
      await assert.rejects(c.query("UPDATE lead_notes SET body = 'x'"), /permission denied/);
      await assert.rejects(c.query('DELETE FROM mail_notifications'), /permission denied/);
      assert.equal((await c.query('SELECT 1 FROM lead_notes')).rowCount, 0, 'no context');
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenants['company-b'].id]);
      assert.equal((await c.query('SELECT 1 FROM lead_notes')).rowCount, 0, 'company B');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenants.nova.id]);
      assert.ok((await c.query('SELECT 1 FROM lead_notes')).rowCount > 0, 'Nova');
      await c.query('ROLLBACK');
    } finally { await c.end(); }
  });
});

describe('12.3 next contact and "today"', () => {
  test('date limits; closing removes the date; a closed lead takes no date', async () => {
    const id = await leadId('Nova Lead 2');
    for (const date of [berlinDay(-1), berlinDay(368), '2027-02-30', 'tomorrow', undefined, 5]) {
      assert.equal((await put(manager, `/api/leads/${id}/next-contact`, { date })).status, 400, String(date));
    }
    assert.equal((await put(manager, `/api/leads/${id}/next-contact`, { date: berlinDay() })).status, 204);
    assert.equal((await manager.post('nova', `/api/leads/${id}/status`, { from: 'NEW', to: 'IN_PROGRESS' })).status, 204);
    assert.equal((await card(id)).nextContactOn, berlinDay(), 'other statuses keep the date');
    assert.equal((await manager.post('nova', `/api/leads/${id}/status`, { from: 'IN_PROGRESS', to: 'CLOSED' })).status, 204);
    assert.equal((await card(id)).nextContactOn, null);
    const before = (await card(id)).notes.length;
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'x', nextContactOn: berlinDay() })).status, 400);
    assert.equal((await card(id)).notes.length, before);
    assert.equal((await put(manager, `/api/leads/${id}/next-contact`, { date: null })).status, 204);
    assert.equal((await manager.post('nova', `/api/leads/${id}/notes`, { body: 'Notiz geht weiter' })).status, 204);
    assert.equal((await manager.post('nova', `/api/leads/${id}/status`, { from: 'CLOSED', to: 'NEW' })).status, 204);
  });

  test('today: overdue first; mine includes unassigned and leads of disabled members; the default depends on the role', async () => {
    const ids = await Promise.all(['Nova Lead 1', 'Nova Lead 2', 'Nova Lead 3'].map(leadId));
    const nova = tenants.nova.id;
    const setDay = (id, offset, user) => owner(`UPDATE leads SET next_contact_on = $2, assigned_to_id = $3 WHERE id = $1`, [id, berlinDay(offset), user], nova);
    const adminId = users['admin@nova.example'].id;
    await setDay(ids[0], 0, MANAGER()); await setDay(ids[1], -3, null); await setDay(ids[2], 0, adminId);
    const names = async (b, q = '') => (await b.get('nova', '/api/leads/today' + q)).json.items.map(i => i.name);
    const mine = await manager.get('nova', '/api/leads/today');
    assert.deepEqual([mine.json.today, mine.json.scope, mine.json.total], [berlinDay(), 'mine', 2]);
    assert.deepEqual(mine.json.items.map(i => i.name), ['Nova Lead 2', 'Nova Lead 1']);
    assert.ok(mine.json.items.every(i => !('message' in i)));
    assert.equal((await names(manager, '?scope=all')).length, 3);
    assert.equal((await names(admin)).length, 3, 'admin sees all by default');
    assert.deepEqual((await names(admin, '?scope=mine')).sort(), ['Nova Lead 2', 'Nova Lead 3']);
    await owner('UPDATE memberships SET is_active = false WHERE user_id = $1', [MANAGER()], nova);
    try { assert.equal((await names(admin, '?scope=mine')).length, 3, 'a disabled member\'s lead is nobody\'s'); }
    finally { await owner('UPDATE memberships SET is_active = true WHERE user_id = $1', [MANAGER()], nova); }
    await setDay(ids[0], 1, MANAGER());
    assert.deepEqual(await names(manager), ['Nova Lead 2'], 'tomorrow is not today');
    assert.equal((await manager.get('nova', '/api/leads/today?scope=x')).status, 400);
    assert.deepEqual((await bAdmin.get('company-b', '/api/leads/today')).json.items, []);
  });

  test('13.5 home: snippet is the latest note or the message; unanswered are new, free, without notes, date or contact, oldest first', async () => {
    const create = async (name, message) => (await admin.post('nova', '/api/leads', { name, phone: '+49 3', message })).json.id;
    const home = async (b = admin, q = '') => (await b.get('nova', '/api/leads/today' + q)).json;
    const waiting = async () => (await home()).unanswered.items.map(i => i.name).filter(n => n.startsWith('Home '));
    const [a, b, c, d, e] = [await create('Home A', 'Hallo\n\n Welt'), await create('Home B', 'x'.repeat(300)), await create('Home C'), await create('Home D'), await create('Home E')];
    assert.deepEqual(await waiting(), ['Home A', 'Home B', 'Home C', 'Home D', 'Home E']);
    const first = await home();
    const snippet = (h, name) => h.unanswered.items.find(i => i.name === name).snippet;
    assert.equal(snippet(first, 'Home A'), 'Hallo Welt');
    assert.equal([...snippet(first, 'Home B')].length, 161, 'only the beginning leaves the server');
    assert.equal(snippet(first, 'Home C'), null);
    assert.ok(first.unanswered.items.every(i => !('message' in i) && !('notes' in i)));
    assert.equal((await home(manager)).unanswered.total, first.unanswered.total, 'free leads are shown to both roles');

    assert.equal((await manager.post('nova', `/api/leads/${b}/notes`, { body: 'Erste Notiz' })).status, 204);
    assert.equal((await manager.post('nova', `/api/leads/${c}/take`, {})).status, 204);
    assert.equal((await manager.post('nova', `/api/leads/${d}/contacted`, {})).status, 204);
    assert.equal((await put(manager, `/api/leads/${e}/next-contact`, { date: berlinDay() })).status, 204);
    assert.deepEqual(await waiting(), ['Home A']);
    await manager.post('nova', `/api/leads/${a}/notes`, { body: 'Alt', nextContactOn: berlinDay() });
    await manager.post('nova', `/api/leads/${a}/notes`, { body: 'Neu' });
    const due = (await home(admin, '?scope=all')).items;
    assert.equal(due.find(i => i.name === 'Home A').snippet, 'Neu');
    assert.equal(due.find(i => i.name === 'Home E').snippet, null);
    assert.equal((await list(admin)).json.today, berlinDay());
    for (const id of [a, b, c, d, e]) await del(admin, `/api/leads/${id}`);
  });

  test('12.9 contact history: scheduled, moved, contacted, removed, closed; one action shares one time', async () => {
    const { id } = (await admin.post('nova', '/api/leads', { name: 'History Lead', phone: '+49 2' })).json;
    const events = async () => (await card(id)).contacts.map(c => [c.kind, c.previousOn, c.plannedOn, c.actor.name]).reverse();
    const [d1, d2, d3] = [berlinDay(1), berlinDay(2), berlinDay(3)];
    const put1 = date => put(manager, `/api/leads/${id}/next-contact`, { date });
    assert.equal((await put1(null)).status, 204);
    assert.deepEqual(await events(), [], 'nothing to remove, nothing to record');
    await put1(d1); await put1(d1); await put1(d2);
    assert.equal((await manager.post('nova', `/api/leads/${id}/contacted`, { body: 'Will Probetraining', nextContactOn: d3 })).status, 204);
    assert.equal((await card(id)).nextContactOn, d3);
    assert.equal((await admin.post('nova', `/api/leads/${id}/contacted`, {})).status, 204);
    assert.equal((await card(id)).nextContactOn, null, 'the planned date is closed');
    assert.equal((await admin.post('nova', `/api/leads/${id}/contacted`, {})).status, 204, 'also without a planned date');
    await put1(d1); await put1(null); await put1(d2);
    assert.equal((await admin.post('nova', `/api/leads/${id}/status`, { from: 'NEW', to: 'CLOSED' })).status, 204);
    assert.deepEqual(await events(), [
      ['SCHEDULED', null, d1, 'Shared Manager'], ['SCHEDULED', d1, d2, 'Shared Manager'],
      ['DONE', null, d2, 'Shared Manager'], ['SCHEDULED', null, d3, 'Shared Manager'],
      ['DONE', null, d3, 'Nova Admin'], ['DONE', null, null, 'Nova Admin'],
      ['SCHEDULED', null, d1, 'Shared Manager'], ['CANCELED', null, d1, 'Shared Manager'],
      ['SCHEDULED', null, d2, 'Shared Manager'], ['CANCELED', null, d2, 'Nova Admin'],
    ]);
    const lead = await card(id);
    const talk = lead.contacts.filter(c => c.createdAt === lead.notes[0].createdAt);
    assert.deepEqual(talk.map(c => c.kind).sort(), ['DONE', 'SCHEDULED'], 'note, contact and new date belong together');
    assert.equal(lead.contacts[0].createdAt, lead.history.at(-1).createdAt);

    const before = lead.contacts.length;
    for (const [body, status] of [[{ nextContactOn: d1 }, 400], [{ body: '' }, 400], [{ nextContactOn: '2020-01-01' }, 400], [{ body: 'x'.repeat(2001) }, 400]]) {
      assert.equal((await manager.post('nova', `/api/leads/${id}/contacted`, body)).status, status, JSON.stringify(body).slice(0, 30));
    }
    assert.deepEqual([(await card(id)).contacts.length, (await card(id)).notes.length], [before, 1], 'refused as a whole');
    assert.equal((await bAdmin.post('company-b', `/api/leads/${id}/contacted`, {})).status, 404);

    const c = new pg.Client({ connectionString: env.appUrl });
    await c.connect();
    try {
      await assert.rejects(c.query('DELETE FROM lead_contact_events'), /permission denied/);
      await assert.rejects(c.query('UPDATE lead_contact_events SET planned_on = NULL'), /permission denied/);
      assert.equal((await c.query('SELECT 1 FROM lead_contact_events')).rowCount, 0, 'no company context');
    } finally { await c.end(); }
    assert.equal((await del(admin, `/api/leads/${id}`)).status, 204);
    assert.equal((await owner('SELECT 1 FROM lead_contact_events WHERE lead_id = $1', [id], tenants.nova.id)).rowCount, 0, 'removed with the lead');
  });

  test('12.9 parallel changes of the date leave an unbroken history', async () => {
    const { id } = (await admin.post('nova', '/api/leads', { name: 'Parallel Lead', phone: '+49 3' })).json;
    await Promise.all([1, 2, 3, 4].map(n => put(n % 2 ? admin : manager, `/api/leads/${id}/next-contact`, { date: berlinDay(n) })));
    const lead = await card(id);
    assert.equal(lead.contacts.length, 4);
    const chain = new Map(lead.contacts.map(c => [c.previousOn, c.plannedOn]));
    let at = null; for (let i = 0; i < 4; i += 1) at = chain.get(at);
    assert.equal(at, lead.nextContactOn);
    await del(admin, `/api/leads/${id}`);
  });

  test('deleting a lead removes its notes and queued mail', async () => {
    const { id } = (await admin.post('nova', '/api/leads', { name: 'Delete Me', phone: '+49 1' })).json;
    await admin.post('nova', `/api/leads/${id}/notes`, { body: 'privat' });
    assert.equal((await put(admin, `/api/leads/${id}/assignee`, { userId: MANAGER() })).status, 204);
    const count = async () => (await owner('SELECT (SELECT count(*) FROM lead_notes WHERE lead_id = $1)::int AS n, (SELECT count(*) FROM mail_notifications WHERE lead_id = $1)::int AS m', [id], tenants.nova.id)).rows[0];
    assert.deepEqual(await count(), { n: 1, m: 1 });
    assert.equal((await del(admin, `/api/leads/${id}`)).status, 204);
    assert.deepEqual(await count(), { n: 0, m: 0 });
  });
});

describe('12.6 settings and returning to the lead after sign-in', () => {
  test('defaults; everyone changes only their own switches in this company', async () => {
    const get = async (b, slug = 'nova') => (await b.get(slug, '/api/notifications/settings')).json;
    assert.deepEqual(await get(manager), { newLead: false, assigned: true, daily: true });
    assert.equal((await put(manager, '/api/notifications/settings', { newLead: true, assigned: false, daily: false })).status, 204);
    assert.deepEqual(await get(manager), { newLead: true, assigned: false, daily: false });
    assert.deepEqual(await get(admin), { newLead: false, assigned: true, daily: true });
    const inB = (await owner('SELECT notify_new_lead FROM memberships WHERE user_id = $1', [MANAGER()], tenants['company-b'].id)).rows;
    assert.deepEqual(inB, [{ notify_new_lead: false }], 'the same person in another company');
    for (const bad of [{}, { newLead: true, assigned: true }, { newLead: 'yes', assigned: true, daily: true }]) assert.equal((await put(manager, '/api/notifications/settings', bad)).status, 400);
  });

  /** Переход app → Nova; страница, с которой начали, передаётся в to. */
  async function open(b, to, { signIn = false } = {}) {
    const start = await b.get('nova', '/api/auth/handoff/start' + (to === undefined ? '' : '?to=' + encodeURIComponent(to)));
    assert.equal(start.status, 303);
    assert.ok(!start.headers.location.includes('/leads'), 'the page address does not leave the company host');
    if (signIn) assert.equal((await b.post('app', '/api/auth/login', { email: 'admin@nova.example', password: SEED_PASSWORD })).status, 200);
    return (await b.enter('nova')).headers.location; // повторный старт — без to, как после ввода пароля
  }

  test('the lead opens after entering the password; once; other addresses are refused', async () => {
    const path = '/leads/' + await leadId('Nova Lead 1');
    const b = new Browser(port);
    assert.equal(await open(b, path, { signIn: true }), path);
    assert.equal((await b.enter('nova')).headers.location, '/', 'used once');
    assert.equal(await open(b, '/leads'), '/leads');
    assert.equal(await open(b, '/notifications'), '/notifications');
    assert.equal(await open(b, '/settings'), '/settings');
    for (const bad of ['//evil.example', 'https://evil.example/leads', '/leads/../users', '/leads?x=1', '/leads/x', '/\\evil.example', '/api/auth/logout', path + '\n']) {
      assert.equal(await open(b, bad), '/', bad);
    }
    await b.get('nova', '/api/auth/handoff/start?to=' + encodeURIComponent(path));
    assert.equal(await open(b, '/'), '/', 'opening the home page forgets the old address');
  });
});
