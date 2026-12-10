/* Notifications (worker/push.js) : chiffrement conforme à la RFC 8291
   (son exemple, octet pour octet), signature VAPID vérifiable, envoi
   réservé à l'administrateur, appareils disparus retirés. Faux
   Supabase et faux services d'envoi (Apple, Google) qui déchiffrent
   ce qu'ils reçoivent comme le ferait le téléphone.
   Lancement : node tests/push-worker.test.mjs */
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { encrypt, reminders } from '../worker/push.js';
import { b64u, unb64u } from '../worker/common.js';

const S = crypto.subtle;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const enc = (s) => new TextEncoder().encode(s);
const jwkOf = (pub, d) => ({ kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ...(d && { d }) });

/* ---------- 1. Exemple de la RFC 8291 (section 5 et annexe A) ---------- */
{
  const asPub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const local = {
    publicKey: await S.importKey('raw', asPub, ECDH, true, []),
    privateKey: await S.importKey('jwk', jwkOf(asPub, 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), ECDH, false, ['deriveBits']),
  };
  const sub = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const body = await encrypt(sub, enc('When I grow up, I want to be a watermelon'), { salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'), local });
  assert.equal(b64u(body), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    'message chiffré identique à celui de la RFC');
}

/* ---------- 2. Un téléphone : clés de l'appareil, déchiffrement ---------- */
async function phone(endpoint) {
  const keys = await S.generateKey(ECDH, true, ['deriveBits']);
  const secret = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await S.exportKey('raw', keys.publicKey));
  return { endpoint, p256dh: b64u(pub), auth: b64u(secret), keys, secret, pub };
}
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info },
  await S.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
async function decrypt(ph, body) {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen);
  const shared = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', asPub, ECDH, false, []) }, ph.keys.privateKey, 256);
  const ikm = await hkdf(ph.secret, shared, new Uint8Array([...enc('WebPush: info\0'), ...ph.pub, ...asPub]), 32);
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: nonce }, await S.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), body.slice(21 + idlen)));
  assert.equal(plain.at(-1), 2, 'délimiteur du dernier bloc');
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

/* Clés du serveur (comme celles collées sur Cloudflare). */
const vapid = await S.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const VAPID_PUBLIC_KEY = b64u(await S.exportKey('raw', vapid.publicKey));
const VAPID_PRIVATE_KEY = (await S.exportKey('jwk', vapid.privateKey)).d;

const ADMIN = '00000000-0000-0000-0000-000000000001', JOUEUR = '00000000-0000-0000-0000-000000000004', AUTRE = '00000000-0000-0000-0000-000000000009';
const jwt = (sub) => `x.${b64u(enc(JSON.stringify({ sub })))}.y`;
const TOKENS = { [jwt(ADMIN)]: { admin: true, club: 1 }, [jwt(JOUEUR)]: { admin: false, club: 1 }, [jwt(AUTRE)]: { admin: true, club: 2 } };
const PLAYERS = [{ id: 10, club: 1, auth_user_id: JOUEUR }, { id: 11, club: 1, auth_user_id: null }, { id: 20, club: 2, auth_user_id: AUTRE }];
const iphone = await phone('https://web.push.apple.com/QGuQ1');
const android = await phone('https://fcm.googleapis.com/fcm/send/abc');
const ancien = await phone('https://fcm.googleapis.com/fcm/send/parti');
const monTel = await phone('https://web.push.apple.com/admin');
let SUBS = [
  { id: 1, user_id: JOUEUR, club: 1, ...iphone }, { id: 2, user_id: JOUEUR, club: 1, ...android },
  { id: 3, user_id: JOUEUR, club: 1, ...ancien }, { id: 4, user_id: ADMIN, club: 1, ...monTel },
];
const received = [];
const TAKE = {};   // réponses de calendar_notifs_take par jeton
const SORE = {};   // réponses de soreness_notifs_take par jeton
const CHAT = {};   // réponses de message_notifs_take par jeton
const CLUB_CHAT = {};   // réponses de club_message_notifs_take (lmfc_v92.sql)
const CRON = { secret: 'c'.repeat(64), calls: [] };   // rehab_reminders_due / _gone (lmfc_v88.sql)
const REMIND = {};   // rpe_remind_take : réponse ou refus de la base, puis ce que le Worker lui renvoie

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.origin !== 'https://sb.test') {   // service d'envoi
    const [scheme, t, k] = init.headers.authorization.match(/^(vapid) t=([^,]+), k=(.+)$/).slice(1);
    assert.equal(scheme, 'vapid');
    assert.equal(k, VAPID_PUBLIC_KEY);
    const [h, c, sig] = t.split('.');
    assert.ok(await S.verify({ name: 'ECDSA', hash: 'SHA-256' }, vapid.publicKey, unb64u(sig), enc(`${h}.${c}`)), 'signature VAPID valide');
    const claims = JSON.parse(new TextDecoder().decode(unb64u(c)));
    assert.equal(claims.aud, u.origin, 'jeton pour CE service');
    assert.match(claims.sub, /^https:\/\//);
    assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600, 'expire en moins de 24 h');
    assert.equal(init.headers['content-encoding'], 'aes128gcm');
    if (u.pathname.endsWith('/parti')) return new Response('', { status: 410 });
    const ph = [iphone, android, monTel].find(p => p.endpoint === url);
    received.push({ to: url, msg: await decrypt(ph, init.body) });
    return new Response('', { status: 201 });
  }
  assert.equal(init.headers.apikey, 'cle-publique');
  if (u.pathname.startsWith('/rest/v1/rpc/rehab_reminders_')) {   // lmfc_v88.sql : sans compte, le secret seul
    assert.equal(init.headers.authorization, undefined, 'aucun jeton de compte');
    const args = JSON.parse(init.body);
    CRON.calls.push([u.pathname.split('/').pop(), args]);
    if (args.p_secret !== CRON.secret) return Response.json({ code: '42501', message: 'Refusé.' }, { status: 403 });
    return Response.json(u.pathname.endsWith('_due') ? CRON.out : args.p_ids.length);
  }
  const who = TOKENS[init.headers.authorization.replace('Bearer ', '')];
  if (!who) return new Response('{"message":"JWT expired"}', { status: 401 });
  const inList = (k) => (u.searchParams.get(k) || '').replace(/^in\.\(|\)$/g, '').split(',');
  if (u.pathname === '/rest/v1/rpc/is_club_admin') return Response.json(who.admin);
  if (u.pathname === '/rest/v1/rpc/calendar_notifs_take') {   // lmfc_v30.sql : messages préparés par la base, pour CET appelant
    const mine = TAKE[init.headers.authorization.replace('Bearer ', '')] || { messages: [], more: false };
    return Response.json(mine);
  }
  if (u.pathname === '/rest/v1/rpc/soreness_notifs_take') {   // lmfc_v35.sql : alerte du joueur appelant
    return Response.json(SORE[init.headers.authorization.replace('Bearer ', '')] || { messages: [] });
  }
  if (u.pathname === '/rest/v1/rpc/message_notifs_take') {   // lmfc_v87.sql : messages de réathlé de l'appelant
    return Response.json(CHAT[init.headers.authorization.replace('Bearer ', '')] || { messages: [] });
  }
  if (u.pathname === '/rest/v1/rpc/club_message_notifs_take') {   // lmfc_v92.sql : messagerie du club
    return Response.json(CLUB_CHAT[init.headers.authorization.replace('Bearer ', '')] || { messages: [] });
  }
  if (u.pathname === '/rest/v1/rpc/remind_take') {   // lmfc_v59.sql : avis et vidéos, même circuit
    REMIND.fn = 'remind_take'; REMIND.args = JSON.parse(init.body);
    return REMIND.error ? Response.json({ message: REMIND.error }, { status: 400 }) : Response.json(REMIND.out);
  }
  if (u.pathname === '/rest/v1/rpc/rpe_remind_take') {   // lmfc_v50.sql : la base choisit et trace
    REMIND.args = JSON.parse(init.body);
    return REMIND.error ? Response.json({ message: REMIND.error }, { status: 400 }) : Response.json(REMIND.out);
  }
  if (u.pathname === '/rest/v1/rpc/rpe_remind_done') { REMIND.done = JSON.parse(init.body); return new Response(null, { status: 204 }); }
  if (u.pathname === '/rest/v1/players') {   // RLS : joueurs du club
    return Response.json(PLAYERS.filter(p => p.club === who.club && p.auth_user_id && inList('id').includes(String(p.id))).map(p => ({ auth_user_id: p.auth_user_id })));
  }
  if (u.pathname === '/rest/v1/push_subscriptions') {   // RLS : appareils du club
    const mine = SUBS.filter(s => s.club === who.club && who.admin);
    if (init.method === 'DELETE') { SUBS = SUBS.filter(s => !(mine.includes(s) && inList('id').includes(String(s.id)))); return new Response(null, { status: 204 }); }
    return Response.json(mine.filter(s => inList('user_id').includes(s.user_id)).map(({ id, user_id, endpoint, p256dh, auth }) => ({ id, user_id, endpoint, p256dh, auth })));
  }
  return new Response('inconnu', { status: 404 });
};

const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'cle-publique', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY };
const call = (method, path, { token, body } = {}, e = env) => worker.fetch(new Request(`https://site.test${path}`, {
  method, body: body && JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {},
}), e);
const MSG = { title: 'Entraînement avancé', body: 'Rendez-vous 17 h 30 au stade.', url: 'mon-espace.html' };

/* ---------- 3. Clé publique ---------- */
assert.deepEqual(await (await call('GET', '/api/push/key')).json(), { key: VAPID_PUBLIC_KEY });
let r = await call('GET', '/api/push/key', {}, { ...env, VAPID_PRIVATE_KEY: undefined });
assert.equal(r.status, 503, 'clé absente sur Cloudflare : 503');
assert.doesNotMatch((await r.json()).error, /VAPID|secret|Cloudflare/i, 'aucun détail technique à l’écran');

/* ---------- 4. Droits ---------- */
assert.equal((await call('POST', '/api/push/send', { body: { ...MSG, player_ids: [10] } })).status, 401, 'sans connexion');
assert.equal((await call('POST', '/api/push/send', { token: jwt(JOUEUR), body: { ...MSG, player_ids: [10] } })).status, 403, 'un joueur n’envoie pas');
assert.equal((await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, title: '', player_ids: [10] } })).status, 400, 'titre requis');
assert.equal((await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, player_ids: ['10 or 1=1'] } })).status, 400, 'identifiants numériques');
assert.equal((await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, player_ids: Array.from({ length: 16 }, (_, i) => i) } })).status, 400, '15 joueurs par appel');

/* ---------- 5. Envoi : chaque appareil du joueur, l'appareil disparu est retiré ---------- */
r = await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, player_ids: [10, 11] } });
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { devices: 3, sent: 2, users: 1, gone: 1 });
assert.deepEqual(received.map(x => x.to).sort(), [android.endpoint, iphone.endpoint].sort(), 'iPhone et Android du joueur');
received.forEach(x => assert.deepEqual(x.msg, MSG, 'message déchiffré par le téléphone'));
assert.ok(!SUBS.some(s => s.id === 3), 'appareil désabonné (410) retiré de la base');

/* Lien hors du site remplacé par l'accueil ; l'admin d'un autre club n'atteint pas nos joueurs. */
received.length = 0;
await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, url: 'https://ailleurs.test/', player_ids: [10] } });
assert.ok(received.length && received.every(x => x.msg.url === 'index.html'), 'lien externe refusé');
received.length = 0;
r = await (await call('POST', '/api/push/send', { token: jwt(AUTRE), body: { ...MSG, player_ids: [10] } })).json();
assert.equal(r.devices, 0, 'joueur d’un autre club : aucun appareil');
assert.equal(received.length, 0);

/* « M'envoyer un test » : seulement les appareils de l'admin. */
r = await (await call('POST', '/api/push/send', { token: jwt(ADMIN), body: { ...MSG, self: true } })).json();
assert.deepEqual(r, { devices: 1, sent: 1, users: 1, gone: 0 });
assert.deepEqual(received.map(x => x.to), [monTel.endpoint]);

/* ---------- 6. Calendrier (lmfc_v30.sql) : les messages préparés par la base, rien de la page ---------- */
received.length = 0;
const COACH = '00000000-0000-0000-0000-000000000002';
TOKENS[jwt(COACH)] = { admin: false, club: 1 };
const CAL = { title: '2 séances ajoutées', body: 'Entraînement · du jeu. 07/01 au ven. 08/01', url: 'calendrier.html' };
TAKE[jwt(COACH)] = { messages: [{ ...CAL, subs: [iphone, android].map((p, i) => ({ id: 1 + i, ...p })) }], more: true };
assert.equal((await call('POST', '/api/push/calendar')).status, 401, 'sans connexion');
assert.equal((await call('GET', '/api/push/calendar', { token: jwt(COACH) })).status, 405);
r = await call('POST', '/api/push/calendar', { token: jwt(COACH), body: { title: 'texte de la page', player_ids: [10] } });
assert.deepEqual(await r.json(), { devices: 2, sent: 2, more: true }, 'un coach : ses changements, pas besoin d’être admin');
received.forEach(x => assert.deepEqual(x.msg, CAL, 'texte de la base, jamais celui envoyé par la page'));
TAKE[jwt(COACH)] = { messages: [{ ...CAL, url: 'https://ailleurs.test/', subs: [{ id: 1, ...iphone }] }], more: false };
received.length = 0;
assert.deepEqual(await (await call('POST', '/api/push/calendar', { token: jwt(COACH) })).json(), { devices: 1, sent: 1, more: false });
assert.equal(received[0].msg.url, 'index.html', 'lien hors du site refusé');
assert.deepEqual(await (await call('POST', '/api/push/calendar', { token: jwt(JOUEUR) })).json(), { devices: 0, sent: 0, more: false }, 'rien en attente');

/* ---------- Alerte courbatures : déclenchée par le joueur, vers le staff ---------- */
const ALERT = { title: 'Courbatures : Yanis ADAME', body: '3 jours de suite : mollets.', url: 'suivi-rpe.html?vue=courbatures' };
SORE[jwt(JOUEUR)] = { messages: [{ ...ALERT, subs: [{ id: 7, ...iphone }, { id: 8, ...android }] }] };
assert.equal((await call('POST', '/api/push/soreness')).status, 401, 'sans connexion');
assert.equal((await call('GET', '/api/push/soreness', { token: jwt(JOUEUR) })).status, 405);
received.length = 0;
r = await call('POST', '/api/push/soreness', { token: jwt(JOUEUR), body: { title: 'texte de la page' } });
assert.deepEqual(await r.json(), { devices: 2, sent: 2, more: false }, 'les appareils du staff renvoyés par la base');
received.forEach(x => assert.deepEqual(x.msg, ALERT, 'texte de la base, jamais celui de la page'));
assert.deepEqual(await (await call('POST', '/api/push/soreness', { token: jwt(COACH) })).json(), { devices: 0, sent: 0, more: false }, 'rien pour un autre compte');

/* ---------- Message de réathlé reçu (lmfc_v87.sql) : la base choisit, jamais le texte ---------- */
const NOTE = { title: 'Nouveau message de Rémi', body: 'Ouvre Ma réathlé pour le lire.', url: 'ma-reathle.html?vue=messages' };
CHAT[jwt(COACH)] = { messages: [{ ...NOTE, subs: [{ id: 9, ...iphone }] }] };
assert.equal((await call('POST', '/api/push/message')).status, 401, 'sans connexion');
assert.equal((await call('GET', '/api/push/message', { token: jwt(COACH) })).status, 405);
received.length = 0;
r = await call('POST', '/api/push/message', { token: jwt(COACH), body: { title: 'texte de la page' } });
assert.deepEqual(await r.json(), { devices: 1, sent: 1, more: false }, 'les appareils renvoyés par la base');
assert.deepEqual(received[0].msg, NOTE, 'texte de la base, jamais celui de la page');
assert.deepEqual(await (await call('POST', '/api/push/message', { token: jwt(JOUEUR) })).json(), { devices: 0, sent: 0, more: false });

/* ---------- Messagerie du club (lmfc_v92.sql) : même circuit, file à part ---------- */
const CLUB_NOTE = { title: 'Nouveau message de Coach Martin', body: 'Ouvre Messages pour le lire.', url: 'mes-messages.html?c=4' };
CLUB_CHAT[jwt(COACH)] = { messages: [{ ...CLUB_NOTE, subs: [{ id: 9, ...iphone }] }] };
assert.equal((await call('POST', '/api/push/chat')).status, 401, 'sans connexion');
received.length = 0;
r = await call('POST', '/api/push/chat', { token: jwt(COACH), body: { title: 'texte de la page' } });
assert.deepEqual(await r.json(), { devices: 1, sent: 1, more: false });
assert.deepEqual(received[0].msg, CLUB_NOTE, 'texte de la base, jamais celui de la page');
assert.deepEqual(await (await call('POST', '/api/push/chat', { token: jwt(JOUEUR) })).json(), { devices: 0, sent: 0, more: false });
assert.equal((await call('POST', '/api/push/constructor', { token: jwt(COACH) })).status, 404, 'route inconnue');

/* ---------- Rappels de réathlé (lmfc_v88.sql) : Cron Trigger, sans compte, secret CRON_SECRET ---------- */
const RAPPEL = { title: 'Séance de réathlé demain', body: 'Genou, à 10 h 30 · Salle 2', url: 'ma-reathle.html' };
CRON.out = { messages: [{ ...RAPPEL, subs: [{ id: 1, ...iphone }, { id: 30, ...ancien }] }, { ...RAPPEL, url: 'https://ailleurs.test/', subs: [{ id: 4, ...monTel }] }], more: true };
assert.deepEqual(await reminders(env), { devices: 0, sent: 0 }, 'secret absent : rien, sans erreur');
assert.equal(CRON.calls.length, 0, 'secret absent : la base n’est pas appelée');
received.length = 0;
assert.deepEqual(await reminders({ ...env, CRON_SECRET: CRON.secret }), { devices: 3, sent: 2, gone: 1, more: true });
assert.deepEqual(CRON.calls, [['rehab_reminders_due', { p_secret: CRON.secret, p_max: 12 }], ['rehab_reminders_gone', { p_secret: CRON.secret, p_ids: [30] }]],
  'la file, puis l’appareil désabonné, avec le secret');
assert.deepEqual(received.map(x => x.msg), [RAPPEL, { ...RAPPEL, url: 'index.html' }], 'texte de la base ; lien externe refusé');
await assert.rejects(reminders({ ...env, CRON_SECRET: 'd'.repeat(64) }), /rehab_reminders_due 403/, 'mauvais secret : la base refuse, rien n’est envoyé');
CRON.out = { messages: [], more: false };
CRON.calls.length = 0;
assert.deepEqual(await reminders({ ...env, CRON_SECRET: CRON.secret }), { devices: 0, sent: 0, gone: 0, more: false });
assert.equal(CRON.calls.length, 1, 'rien à envoyer : un seul appel');
const waits = [];
await worker.scheduled({ cron: '*/15 * * * *' }, { ...env, CRON_SECRET: CRON.secret }, { waitUntil: (p) => waits.push(p) });
await Promise.all(waits);
assert.deepEqual([waits.length, CRON.calls.length], [1, 2], 'Cron Trigger : scheduled() lance les rappels');
await worker.scheduled({}, { ...env, CRON_SECRET: 'd'.repeat(64) }, { waitUntil: (p) => waits.push(p) });
await assert.doesNotReject(Promise.all(waits), 'refus de la base : écrit dans les journaux, sans planter le Worker');

/* ---------- Relance RPE (lmfc_v50.sql) : la base décide, le Worker livre et rend compte ---------- */
const RPE = { title: 'Note ton effort (RPE)', body: 'Entraînement du 10/11 : ton RPE n’est pas encore renseigné.', url: 'mon-espace.html?rpe=s42' };
const REM = { kind: 'seance', id: 42, players: [10, 11, 12] };
assert.equal((await call('POST', '/api/push/rpe', { body: REM })).status, 401, 'sans connexion');
assert.equal((await call('GET', '/api/push/rpe', { token: jwt(COACH) })).status, 405);
for (const bad of [{ ...REM, kind: 'autre' }, { ...REM, id: '42' }, { ...REM, players: [] }, { ...REM, players: ['1 or 1=1'] }, { ...REM, players: Array.from({ length: 13 }, (_, i) => i) }]) {
  assert.equal((await call('POST', '/api/push/rpe', { token: jwt(COACH), body: bad })).status, 400, `relance invalide refusée : ${JSON.stringify(bad)}`);
}
SUBS.push({ id: 3, user_id: JOUEUR, club: 1, ...ancien });
REMIND.out = { messages: [{ ...RPE, reminder: 7, player_id: 10, subs: [iphone, ancien].map((p, i) => ({ id: [1, 3][i], ...p })) },
  { ...RPE, reminder: 8, player_id: 12, subs: [{ id: 9, ...ancien }] }], skipped: [{ player_id: 11, reason: 'sans_compte' }] };
received.length = 0;
r = await call('POST', '/api/push/rpe', { token: jwt(COACH), body: REM });
assert.equal(r.status, 200);
assert.deepEqual(REMIND.args, { p_kind: 'seance', p_id: 42, p_players: [10, 11, 12] }, 'la demande de la page passe telle quelle à la base');
assert.deepEqual(await r.json(), { sent: [{ player_id: 10, delivered: 1 }, { player_id: 12, delivered: 0 }], skipped: [{ player_id: 11, reason: 'sans_compte' }] });
assert.deepEqual(received.map(x => x.to), [iphone.endpoint], 'seulement les appareils rendus par la base');
assert.deepEqual(received[0].msg, RPE, 'texte et lien de la base');
assert.deepEqual(REMIND.done, { p_rows: [{ player_id: 10, id: 7, delivered: 1 }, { player_id: 12, id: 8, delivered: 0 }] }, 'livraison notée par relance');
REMIND.error = 'La saisie est fermée (jusqu’à 14 jours après) : le joueur ne peut plus répondre.';
r = await call('POST', '/api/push/rpe', { token: jwt(COACH), body: REM });
assert.equal(r.status, 400);
assert.match((await r.json()).error, /saisie est fermée/, 'le refus de la base est dit tel quel');

/* ---------- Relances d'avis et de vidéos (lmfc_v59.sql) : même circuit, autre fonction de la base ---------- */
delete REMIND.error;
for (const bad of [{ kind: 'seance', id: 1, players: [10] }, { kind: 'avis', id: null, players: [10] }, { kind: 'video', id: 3, players: [10] },
  { kind: 'video', players: Array.from({ length: 13 }, (_, i) => i) },
  { kind: 'courbatures', id: 4, players: [10] }, { kind: 'formulaire', id: null, players: [10] }, { kind: 'formulaire', id: '7', players: [10] }]) {
  assert.equal((await call('POST', '/api/push/remind', { token: jwt(COACH), body: bad })).status, 400, `relance invalide refusée : ${JSON.stringify(bad)}`);
}
assert.equal((await call('POST', '/api/push/remind', { body: { kind: 'video', players: [10] } })).status, 401, 'sans connexion');
const VID = { title: 'Vidéos à regarder', body: '2 vidéos envoyées par le staff ne sont pas encore regardées.', url: 'mes-videos.html?rappel=21' };
REMIND.out = { messages: [{ ...VID, reminder: 21, player_id: 10, subs: [{ id: 1, ...iphone }] }], skipped: [{ player_id: 12, reason: 'a_jour' }] };
received.length = 0;
r = await call('POST', '/api/push/remind', { token: jwt(COACH), body: { kind: 'video', players: [10, 12] } });
assert.equal(r.status, 200);
assert.equal(REMIND.fn, 'remind_take', 'fonction des relances d’avis et de vidéos');
assert.deepEqual(REMIND.args, { p_kind: 'video', p_id: null, p_players: [10, 12] });
assert.deepEqual(await r.json(), { sent: [{ player_id: 10, delivered: 1 }], skipped: [{ player_id: 12, reason: 'a_jour' }] });
assert.deepEqual(received[0].msg, VID, 'lien avec la relance (lecture)');
REMIND.fn = null;
r = await call('POST', '/api/push/remind', { token: jwt(COACH), body: { kind: 'avis', id: 5, players: [10] } });
assert.deepEqual([REMIND.fn, REMIND.args.p_id], ['remind_take', 5], 'avis : le match');
/* lmfc_v79.sql : courbatures du jour (sans identifiant) et formulaire (son identifiant). */
REMIND.fn = null;
r = await call('POST', '/api/push/remind', { token: jwt(COACH), body: { kind: 'courbatures', players: [10] } });
assert.deepEqual([r.status, REMIND.fn, REMIND.args], [200, 'remind_take', { p_kind: 'courbatures', p_id: null, p_players: [10] }], 'courbatures : sans identifiant');
r = await call('POST', '/api/push/remind', { token: jwt(COACH), body: { kind: 'formulaire', id: 7, players: [10] } });
assert.deepEqual([r.status, REMIND.args.p_kind, REMIND.args.p_id], [200, 'formulaire', 7], 'formulaire : son identifiant');

console.log('push-worker : OK (RFC 8291, VAPID, droits, nettoyage, calendrier, courbatures, relances RPE, avis, vidéos, courbatures, formulaires, rappels de réathlé)');
