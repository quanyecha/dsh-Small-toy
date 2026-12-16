// Smoke test for the Client half: loads client.js with a fake browser and asserts the
// notification behaviour. No DSH installation is needed. Run with: node test/smoke.mjs
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const created = [];
class FakeNotification {
  static permission = 'granted';
  static async requestPermission() { return 'granted'; }
  constructor(title, options) { this.title = title; this.options = options; created.push(this); }
  close() { this.closed = true; }
  emitShow() { this.onshow?.(); }
  emitError() { this.onerror?.(); }
}
globalThis.Notification = FakeNotification;

let focused = true;
globalThis.document = { visibilityState: 'visible', hasFocus: () => focused };
globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__pluginDef = def; } }, focus() {} };

await import(pathToFileURL(fileURLToPath(new URL('../client.js', import.meta.url))).href);

const React = {
  createElement: (type, props) => ({ type, props }),
  Fragment: 'Fragment',
  useState: (initial) => [initial, () => {}],
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
};
const plugin = globalThis.__pluginDef.factory((name) => {
  if (name === 'react') return React;
  throw new Error(`unexpected require: ${name}`);
});

// ---------- fake DSH client context ----------

const registrations = [];
const opened = [];
let formValue = { enabled: true, turnComplete: true, approval: true, question: true, condition: 'always' };
const formListeners = new Set();
const fakeForm = {
  getSnapshot: () => ({ status: 'ready', value: formValue, writable: true }),
  subscribe: (listener) => { formListeners.add(listener); return () => formListeners.delete(listener); },
  set: async (field, value) => {
    formValue = { ...formValue, [field]: value };
    for (const listener of formListeners) listener();
    return true;
  },
};

const statusListeners = new Set();
let statusSnapshot = new Map([['s1', { running: true, pendingInteraction: undefined, completionUnread: false, completionFailed: false }]]);

const entries = [
  { type: 'event', event: { type: 'user/message', data: {} } },
  { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: 'x' }, { type: 'text', text: 'hello' }] } } } },
];
let change = { kind: 'replace', entries: [] };
const eventListeners = new Set();
const binding = {
  eventSource: {
    getSnapshot: () => ({ entries, change }),
    subscribe: (listener) => { eventListeners.add(listener); return () => eventListeners.delete(listener); },
  },
  session: { getSnapshot: () => ({ lastAgentError: null }) },
};

const ctx = {
  effect: (callback) => { const dispose = callback(); return typeof dispose === 'function' ? dispose : undefined; },
  on: () => {},
  locale: { register: () => () => {}, bind: () => (key) => key, resolveText: (text) => (text && (text.en || text.zh)) || '' },
  slots: {
    inject: (_key, callback) => { callback(); return () => {}; },
    register: (options, component) => { registrations.push({ options, component }); return () => {}; },
  },
  inject: (_deps, callback) => {
    callback({
      ...ctx,
      configForms: {
        get: (id) => {
          if (id !== 'turn-notify') throw new Error(`unexpected settings entry: ${id}`);
          return fakeForm;
        },
      },
    });
  },
  sessions: {
    list: { getSnapshot: () => ({ byId: { s1: { displayTitle: 'Chat session' } } }), subscribe: () => () => {} },
    binding: (id) => (id === 's1' ? binding : undefined),
    retain: () => { throw new Error('retain must not be used'); },
  },
  uiSession: {
    sessionStatus: {
      getSnapshot: () => statusSnapshot,
      subscribe: (listener) => { statusListeners.add(listener); return () => statusListeners.delete(listener); },
    },
  },
  uiWorkspace: { openSession: (id) => opened.push(id) },
};
plugin.apply(ctx);

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const setStatus = (next) => { statusSnapshot = next; for (const listener of [...statusListeners]) listener(); };
const status = (overrides) => new Map([['s1', { completionUnread: false, completionFailed: false, pendingInteraction: undefined, ...overrides }]]);
const appendTurnEnd = (turn, failed) => {
  const entry = { type: 'event', event: { type: 'turn/end', data: { turn, reason: { kind: failed ? 'error' : 'completed' } } } };
  change = { kind: 'append', entries: [entry] };
  entries.push(entry);
  for (const listener of [...eventListeners]) listener();
};
const props = registrations.find((entry) => entry.options.id === 'turn-notify').options.inject();
const signal = () => props.store.getSnapshot().lastSignal;
const PLATFORM_TAG_PREFIX = 'n#dsh-app://app#';
const last = () => created[created.length - 1];

// ---------- assertions ----------

assert.deepEqual(
  registrations.map((entry) => `${entry.options.name}#${entry.options.id}`),
  ['settings.general.group.notifications.item#turn-notify'],
  'only the settings row is registered (no in-app overlay)',
);

// Turn completes while the window is focused; the default condition is "always".
setStatus(status({ running: false, completionUnread: true }));
assert.equal(created.length, 1, 'the notification is created synchronously inside the signal');
assert.equal(last().title, 'hello');
assert.equal(last().options.body, 'turn.finished');
assert.equal(last().options.silent, false);
assert.ok(last().options.tag.length <= 16, 'the tag stays short');
assert.ok((PLATFORM_TAG_PREFIX + last().options.tag).length <= 64, 'the platform tag stays within the Windows limit');
assert.deepEqual({ delivered: signal().delivered, created: signal().created, shown: signal().shown }, { delivered: true, created: true, shown: false });

last().emitShow();
assert.equal(signal().shown, true, 'the show event is recorded');
last().onclick();
assert.deepEqual(opened, ['s1'], 'clicking opens the session');
assert.equal(last().closed, true, 'clicking closes the notification');

await sleep(2100);
appendTurnEnd(2, false);
setStatus(status({ running: true }));
setStatus(status({ running: false, completionUnread: true }));
assert.equal(created.length, 2, 'the status transition and the turn/end event notify once per turn');

await sleep(2100);
appendTurnEnd(3, false);
assert.equal(created.length, 3, 'a queued turn that keeps running still notifies on turn/end');
assert.notEqual(created[1].options.tag, created[2].options.tag, 'every notification has its own tag');

await sleep(2100);
setStatus(status({ running: true, pendingInteraction: { key: 'approval:1', kind: 'approval', sessionId: 's1', toolName: 'bash', reason: 'rm -rf /tmp/x' } }));
assert.equal(last().title, 'DSH');
assert.equal(last().options.body, 'Approval requested: bash: rm -rf /tmp/x');
setStatus(status({ running: true, pendingInteraction: { key: 'question:1', kind: 'question', sessionId: 's1', questions: [{ question: 'Which branch should I merge into, main or release?' }] } }));
assert.equal(last().options.body, 'Question: Which branch should I merge i…');

await sleep(2100);
await props.set('condition', 'unfocused');
setStatus(status({ running: true }));
setStatus(status({ running: false, completionUnread: true }));
assert.equal(created.length, 5, 'the unfocused condition suppresses while the window is focused');
assert.equal(signal().reason, 'focused');

await sleep(2100);
focused = false;
appendTurnEnd(6, false);
assert.equal(created.length, 6);
last().emitError();
assert.equal(signal().errored, true, 'the error event is recorded');

await props.test();
assert.equal(props.store.getSnapshot().testKey, 'test.sent');
assert.ok(last().options.tag.length <= 16);

console.log('smoke test passed');
