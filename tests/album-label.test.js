import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// lib/album-label.js is a classic script (page.js can't import modules), so
// run it in a sandbox and take the global it defines.
const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../lib/album-label.js', import.meta.url), 'utf8'), ctx);
const { labelFor, partText } = ctx.CpfAlbumLabel;
// Objects made in the sandbox have its own prototypes, which strict
// deepEqual rejects; compare plain copies.
const plain = (x) => JSON.parse(JSON.stringify(x));

const W = (id, over = {}) => ({
  id, name: 'kid-' + id, from: 100, lastChecked: 200, atChecked: [], found: {}, ...over,
});
const chat = (...watches) => ({ chatId: 'g1@g.us', watches });
const ph = (id, t) => ({ id, t });
const done = (id, count, reviewed, ids) => ({ watchId: id, name: 'kid-' + id, state: 'done', count, reviewed, ids });
const progress = (id) => ({ watchId: id, name: 'kid-' + id, state: 'progress', count: 0, reviewed: false, ids: [] });

test('every photo before the watch started: no label', () => {
  assert.deepEqual(plain(labelFor([ph('m1', 50), ph('m2', 99)], chat(W('a')))), []);
});

test('a photo the watch has not reached yet: in progress', () => {
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 250)], chat(W('a')))), [progress('a')]);
});

test('checked with no matches: 0', () => {
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 160)], chat(W('a')))), [done('a', 0, false, [])]);
});

test('checked with matches, one still waiting: count, not reviewed', () => {
  const w = W('a', { found: { m1: true, m3: false } });
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 150), ph('m3', 150)], chat(w))),
    [done('a', 2, false, ['m1', 'm3'])]);
});

test('every match reviewed: reviewed', () => {
  const w = W('a', { found: { m1: true, m2: true } });
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 150)], chat(w))), [done('a', 2, true, ['m1', 'm2'])]);
});

test('album straddling from: only the photos after from count', () => {
  const w = W('a', { found: { m2: false } });
  assert.deepEqual(plain(labelFor([ph('m1', 90), ph('m2', 150)], chat(w))), [done('a', 1, false, ['m2'])]);
});

test('shared timestamp: a sibling not in atChecked is still in progress', () => {
  const half = W('a', { lastChecked: 200, atChecked: ['m1'] });
  assert.deepEqual(plain(labelFor([ph('m1', 200), ph('m2', 200)], chat(half))), [progress('a')]);
  const all = W('a', { lastChecked: 200, atChecked: ['m1', 'm2'] });
  assert.deepEqual(plain(labelFor([ph('m1', 200), ph('m2', 200)], chat(all))), [done('a', 0, false, [])]);
});

test('two watches on one row: one part each, in payload order', () => {
  const a = W('a', { found: { m1: false } });
  const b = W('b', { lastChecked: 120 });
  assert.deepEqual(plain(labelFor([ph('m1', 150)], chat(a, b))), [done('a', 1, false, ['m1']), progress('b')]);
});

test("photos missing from WhatsApp's store are left out", () => {
  const w = W('a', { found: { m2: false } });
  assert.deepEqual(plain(labelFor([ph('m1', undefined), ph('m2', 150)], chat(w))), [done('a', 1, false, ['m2'])]);
  assert.deepEqual(plain(labelFor([ph('m1', undefined)], chat(w))), []);
});

test('no state for the chat: no label', () => {
  assert.deepEqual(plain(labelFor([ph('m1', 150)], undefined)), []);
});

test('partText', () => {
  const s = { inProgress: 'in progress' };
  assert.equal(partText(done('a', 3, false, []), s), 'kid-a 3');
  assert.equal(partText(done('a', 3, true, []), s), 'kid-a 3 ✓');
  assert.equal(partText(done('a', 0, false, []), s), 'kid-a 0');
  assert.equal(partText(progress('a'), s), 'kid-a · in progress');
});

test('partText keeps names as plain text', () => {
  const part = { ...done('a', 1, false, []), name: '<b>Nir</b>' };
  assert.equal(partText(part, {}), '<b>Nir</b> 1'); // page.js sets it with textContent
});

test('a photo that could not be checked (expired): no confident 0', () => {
  const w = W('a', { gone: ['m2'] });
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 150)], chat(w))), []);
});

test('a photo that could not be checked, others matched: the matches still show', () => {
  const w = W('a', { gone: ['m2'], found: { m1: false } });
  assert.deepEqual(plain(labelFor([ph('m1', 150), ph('m2', 150)], chat(w))), [done('a', 1, false, ['m1'])]);
});

// Which photos a row shows. Records are the open chat's messages in order,
// as page.js maps them: { short, key, type, t, fromMe, parent }.
const { indexMessages, rowPhotos } = ctx.CpfAlbumLabel;
const rec = (short, type, t, over = {}) => ({
  short, key: `false_g1@g.us_${short}_p@lid`, type, t, fromMe: false, parent: null, ...over,
});
const keysOf = (r) => plain(r.photos).map((p) => p.id);

test('rowPhotos: a single photo row is that photo', () => {
  const idx = indexMessages([rec('T1', 'chat', 90), rec('P1', 'image', 100)]);
  const r = rowPhotos('P1', idx);
  assert.equal(r.msg.short, 'P1');
  assert.deepEqual(plain(r.photos), [{ id: 'false_g1@g.us_P1_p@lid', t: 100 }]);
});

test("rowPhotos: an 'album' message row is the images that point back to it", () => {
  const album = rec('AL', 'album', 100);
  const idx = indexMessages([
    album,
    rec('A1', 'image', 101, { parent: album.key }),
    rec('V1', 'video', 101, { parent: album.key }),
    rec('A2', 'image', 102, { parent: album.key }),
    rec('X1', 'image', 103),
  ]);
  assert.deepEqual(keysOf(rowPhotos('AL', idx)), [`false_g1@g.us_A1_p@lid`, `false_g1@g.us_A2_p@lid`]);
});

test("rowPhotos: WhatsApp's own grouping 'album-<first>-<last>-<n>' is the images from first to last", () => {
  const idx = indexMessages([
    rec('T1', 'chat', 90),
    rec('3EB0A', 'image', 100), rec('3EB0B', 'image', 100), rec('3EB0C', 'video', 101), rec('3EB0D', 'image', 101),
    rec('3EB0E', 'image', 102),
  ]);
  const r = rowPhotos('album-3EB0A-3EB0D-4', idx);
  assert.equal(r.msg.short, '3EB0A');
  assert.deepEqual(keysOf(r), ['3EB0A', '3EB0B', '3EB0D'].map((s) => `false_g1@g.us_${s}_p@lid`));
});

test("rowPhotos: WhatsApp's own grouping whose last photo isn't loaded shows nothing rather than a part", () => {
  const idx = indexMessages([rec('3EB0A', 'image', 100), rec('3EB0B', 'image', 100)]);
  const r = rowPhotos('album-3EB0A-3EB0Z-3', idx);
  assert.equal(r.msg.short, '3EB0A');
  assert.deepEqual(plain(r.photos), []);
});

test('rowPhotos: an unknown row or a text message has no photos', () => {
  const idx = indexMessages([rec('T1', 'chat', 90)]);
  assert.deepEqual(plain(rowPhotos('nope', idx)), { msg: null, photos: [] });
  assert.deepEqual(plain(rowPhotos('T1', idx).photos), []);
});

/* ---------- chatImages: what listNewImages scans ---------- */

const { chatImages } = ctx.CpfAlbumLabel;
const img = (id, t, over = {}) => ({ id, remote: 'g1@g.us', type: 'image', t, ...over });

test("chatImages: a photo the media query skipped is still scanned if the chat has it", () => {
  // Real case: WhatsApp's media query left out one of two photos sent in
  // the same second, so its album label stayed "in progress" for ever.
  const queried = [img('p1', 936), img('p3', 937)];
  const loaded = [img('p1', 936), img('p2', 937), img('p3', 937)];
  assert.deepEqual(plain(chatImages('g1@g.us', queried, loaded).map((m) => m.id).sort()), ['p1', 'p2', 'p3']);
});

test('chatImages: older photos only the media query knows are kept', () => {
  const queried = [img('old', 10), img('p1', 936)];
  const loaded = [img('p1', 936)];
  assert.deepEqual(plain(chatImages('g1@g.us', queried, loaded).map((m) => m.id)), ['old', 'p1']);
});

test("chatImages: other chats' images and the chat's non-image messages are left out", () => {
  const queried = [img('x', 5, { remote: 'other@g.us' }), img('p1', 6)];
  const loaded = [img('p1', 6), img('a', 6, { type: 'album' }), img('v', 7, { type: 'video' })];
  assert.deepEqual(plain(chatImages('g1@g.us', queried, loaded).map((m) => m.id)), ['p1']);
});

test('chatImages: oldest first, each photo once', () => {
  const out = chatImages('g1@g.us', [img('b', 20), img('a', 10)], [img('c', 15), img('b', 20)]);
  assert.deepEqual(plain(out.map((m) => m.id)), ['a', 'c', 'b']);
});

/* ---------- historySince: what is read when the media query fails ---------- */

const { historySince } = ctx.CpfAlbumLabel;
// A chat of n messages at t = 1..n; read(count) gives the newest `count`.
const history = (n) => {
  const asked = [];
  const all = Array.from({ length: n }, (_, i) => ({ t: i + 1 }));
  return { asked, read: async (count) => { asked.push(count); return all.slice(-count); } };
};

test('historySince: asks for more until it reaches back to since', async () => {
  const h = history(5000);
  const out = await historySince(h.read, 4500);
  assert.deepEqual(h.asked, [200, 800]);
  assert.ok(out.some((m) => m.t === 4501) && out.some((m) => m.t <= 4500));
});

test('historySince: stops at the start of a chat that is shorter than the window', async () => {
  const h = history(300);
  assert.equal((await historySince(h.read, 0)).length, 300);
  assert.deepEqual(h.asked, [200, 800, 3200]);
  assert.equal((await historySince(history(0).read, 0)).length, 0);
});
