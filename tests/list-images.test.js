import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// page.js's listNewImages against a stand-in for wa-js: requests go in and
// answers come out through window messages, as relay.js does it.
const src = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const CHAT = 'g1@g.us';
const RANGE_ERROR = 'First argument to inAnyRange() must be an Array of two-value Arrays';
const msg = (id, t, type = 'image') => ({
  id: { toString: () => id, remote: { toString: () => CHAT }, id, fromMe: false }, type, t,
});

async function list(getMessages, { since = 0, loaded = [] } = {}) {
  let listener;
  const answers = [];
  const window = {
    addEventListener: (_type, fn) => { listener = fn; },
    postMessage: (m) => { if (m.__cpf === 'res') answers.push(m); },
  };
  const ctx = vm.createContext({
    window, console: { log() {} }, setInterval() {}, setTimeout, clearTimeout, requestAnimationFrame() {},
    document: {}, MutationObserver: class { observe() {} },
    WPP: {
      isFullReady: true, on() {}, chat: { getMessages },
      whatsapp: { ChatStore: { get: () => ({ msgs: { getModelsArray: () => loaded } }) } },
    },
  });
  vm.runInContext(src('lib/album-label.js'), ctx);
  vm.runInContext(src('page.js'), ctx);
  await listener({ source: window, data: { __cpf: 'req', id: 1, action: 'listNewImages', args: { chatId: CHAT, since } } });
  return JSON.parse(JSON.stringify(answers[0]));
}

test('listNewImages: the media query is used alone when it works', async () => {
  const asked = [];
  const { result } = await list(async (_id, o) => { asked.push(o.media); return [msg('a', 10)]; });
  assert.deepEqual(asked, ['image']);
  assert.deepEqual(result.fresh.map((m) => m.id), ['a']);
  assert.equal(result.note, null);
});

test('listNewImages: a failing media query falls back to the chat history', async () => {
  const { result, error } = await list(async (_id, o) => {
    if (o.media) throw new Error(RANGE_ERROR);
    return [msg('old', 5), msg('a', 20), msg('text', 21, 'chat'), msg('b', 22)];
  }, { since: 10, loaded: [msg('b', 22), msg('c', 23)] });
  assert.equal(error, undefined);
  assert.deepEqual(result.fresh.map((m) => m.id), ['a', 'b', 'c']);
  assert.match(result.note, /inAnyRange/);
});

test('listNewImages: fails when both fail, even if some photos are loaded', async () => {
  const { result, error } = await list(async (_id, o) => {
    throw new Error(o.media ? RANGE_ERROR : 'history broken');
  }, { loaded: [msg('c', 23)] });
  assert.equal(result, undefined);
  assert.match(error, /inAnyRange.*history broken/);
});
