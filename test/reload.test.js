const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ORIGIN = 'https://team.digitalsamba.com';
const noop = () => {};

const createRoom = () => {
  const posted = [];
  let onMessage;
  const frame = {
    style: {},
    allow: 'camera',
    src: '',
    setAttribute: noop,
    removeAttribute: noop,
    contentWindow: { postMessage: (message) => posted.push(message) },
  };

  global.window = {
    isSecureContext: true,
    location: { href: 'https://partner.example/' },
    addEventListener: (type, handler) => {
      onMessage = handler;
    },
    setTimeout: () => 0,
  };
  global.document = { createElement: () => frame, body: { appendChild: noop } };

  const { DigitalSambaEmbedded } = require(path.resolve(__dirname, '../build/test/index.js'));
  const sdk = new DigitalSambaEmbedded({ url: `${ORIGIN}/room` });

  return {
    sdk,
    posted,
    // loads the frame and returns what the SDK registers with the new page
    load: () => {
      posted.length = 0;
      frame.onload();
      const { eventListeners, UICallbacks, tileActions } = posted.find(
        (message) => message.type === 'connect'
      ).data;

      return {
        events: eventListeners.map((item) => `${item.operation}:${item.event}`),
        callbacks: UICallbacks.map((item) => `${item.operation}:${item.name}`),
        tiles: tileActions.map((item) => `${item.operation}:${item.name}`),
      };
    },
    confirm: () => onMessage({ origin: ORIGIN, data: { DSPayload: { type: 'connected' } } }),
    click: (name) =>
      onMessage({
        origin: ORIGIN,
        data: { DSPayload: { type: 'tileAction', data: { name, source: {} } } },
      }),
  };
};

test('should send the queued operations unchanged when the frame loads for the first time', () => {
  const { sdk, load } = createRoom();

  sdk.addTileAction('action', { scope: 'tile' }, noop);
  sdk.removeTileAction('action');

  assert.deepStrictEqual(load().tiles, ['addTileAction:action', 'removeTileAction:action']);
});

test('should restore everything registered before and after connecting when the frame reloads', () => {
  const { sdk, load, confirm } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addTileAction('early', { scope: 'tile' }, noop);
  load();
  confirm();
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addTileAction('late', { scope: 'tile' }, noop);

  assert.deepStrictEqual(load(), {
    events: ['connectEventListener:click'],
    callbacks: ['connectUICallback:leaveSession'],
    tiles: ['addTileAction:early', 'addTileAction:late'],
  });
});

test('should not restore removed registrations when the frame reloads', () => {
  const { sdk, load, confirm } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addTileAction('action', { scope: 'tile' }, noop);
  load();
  confirm();
  sdk.removeUICallback('leaveSession', noop);
  sdk.removeFrameEventListener('click', 'document', noop);
  sdk.removeTileAction('action');

  assert.deepStrictEqual(load(), { events: [], callbacks: [], tiles: [] });
});

test('should restore an event that still has a listener when the frame reloads', () => {
  const { sdk, load, confirm } = createRoom();
  const removed = () => {};

  load();
  confirm();
  sdk.addFrameEventListener('click', 'document', removed);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.removeFrameEventListener('click', 'document', removed);

  assert.deepStrictEqual(load().events, ['connectEventListener:click']);
});

test('should restore each tile action with the properties it was added with when the frame reloads', () => {
  const { sdk, load, confirm, posted } = createRoom();
  const properties = { scope: 'tile', label: 'Pin' };

  load();
  confirm();
  sdk.addTileAction('pin', properties, noop);
  properties.label = 'Share';
  sdk.addTileAction('share', properties, noop);
  load();

  const { tileActions } = posted.find((message) => message.type === 'connect').data;

  assert.deepStrictEqual(
    tileActions.map((item) => item.properties.label),
    ['Pin', 'Share']
  );
});

test('should connect and restore a tile action whose extra properties cannot be cloned', () => {
  const { sdk, load, confirm, posted } = createRoom();
  const properties = { scope: 'all', label: 'Pin', onClick: noop };
  posted.push = (message) => Array.prototype.push.call(posted, structuredClone(message));

  sdk.addTileAction('before-load', properties, noop);
  load();
  sdk.addTileAction('before-connected', properties, noop);
  confirm();
  sdk.addTileAction('after-connected', properties, noop);

  assert.deepStrictEqual(load().tiles, [
    'addTileAction:before-load',
    'addTileAction:before-connected',
    'addTileAction:after-connected',
  ]);
});

test('should not restore a tile action that could not be sent to the frame', () => {
  const { sdk, load, confirm, posted } = createRoom();

  load();
  confirm();
  posted.push = (message) => Array.prototype.push.call(posted, structuredClone(message));

  assert.throws(() => sdk.addTileAction('pin', { scope: 'all', icon: noop }, noop), {
    name: 'DataCloneError',
  });
  assert.deepStrictEqual(load().tiles, []);
});

const reportedMethods = (posted) =>
  posted
    .filter((message) => message.type === 'duplicateRegistration')
    .map((message) => message.data.method);

test('should report each duplicate registration method once after the frame connects', (t) => {
  t.mock.method(console, 'warn', noop);
  const { sdk, load, confirm, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addUICallback('leaveSession', noop);
  sdk.addUICallback('leaveSession', noop);
  load();
  confirm();
  sdk.addTileAction('pin', { scope: 'tile' }, noop);
  sdk.addTileAction('pin', { scope: 'tile' }, noop);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addFrameEventListener('click', 'document', noop);

  assert.deepStrictEqual(reportedMethods(posted), [
    'addUICallback',
    'addTileAction',
    'addFrameEventListener',
  ]);
});

test('should not report when every name is registered once', () => {
  const { sdk, load, confirm, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addTileAction('pin', { scope: 'tile' }, noop);
  sdk.addFrameEventListener('click', 'document', noop);
  load();
  confirm();

  assert.deepStrictEqual(reportedMethods(posted), []);
});

test('should report a duplicate once per page when it is registered in a frameLoaded listener', (t) => {
  t.mock.method(console, 'warn', noop);
  const { sdk, load, confirm, posted } = createRoom();

  sdk.on('frameLoaded', () => sdk.addUICallback('leaveSession', noop));
  load();
  confirm();
  load();
  confirm();

  assert.deepStrictEqual(reportedMethods(posted), ['addUICallback']);
});

test('should warn about every duplicated name once', (t) => {
  const warn = t.mock.method(console, 'warn', noop);
  const { sdk } = createRoom();

  ['click', 'keydown', 'click', 'keydown', 'click', 'keydown'].forEach((name) =>
    sdk.addFrameEventListener(name, 'document', noop)
  );

  assert.deepStrictEqual(
    warn.mock.calls.map((call) => call.arguments[0].match(/\('(\w+)'\)/)[1]),
    ['click', 'keydown']
  );
});

test('should not report a tile action that is added again with other properties', (t) => {
  const warn = t.mock.method(console, 'warn', noop);
  const { sdk, load, confirm, posted } = createRoom();

  load();
  confirm();
  sdk.addTileAction('pin', { scope: 'all', label: 'Pin' }, noop);
  sdk.addTileAction('pin', { scope: 'all', label: 'Unpin' }, noop);

  assert.deepStrictEqual(reportedMethods(posted), []);
  assert.strictEqual(warn.mock.callCount(), 0);
});

test('should call only the latest tile action listener once per click', () => {
  const { sdk, load, confirm, click } = createRoom();
  const calls = [];

  load();
  confirm();
  sdk.addTileAction('pin', { scope: 'all', label: 'Pin' }, () => calls.push('first'));
  sdk.addTileAction('pin', { scope: 'all', label: 'Unpin' }, () => calls.push('second'));
  click('pin');

  assert.deepStrictEqual(calls, ['second']);
});

test('should ignore a click that arrives after the tile action was removed', () => {
  const { sdk, load, confirm, click } = createRoom();
  const calls = [];

  load();
  confirm();
  sdk.addTileAction('pin', { scope: 'all', label: 'Pin' }, () => calls.push('pin'));
  sdk.removeTileAction('pin');
  click('pin');

  assert.deepStrictEqual(calls, []);
});

test('should keep the event connected when one of two listeners is removed before connecting', () => {
  const { sdk, load } = createRoom();
  const removed = () => {};

  sdk.addUICallback('leaveSession', removed);
  sdk.addUICallback('leaveSession', noop);
  sdk.removeUICallback('leaveSession', removed);
  sdk.addFrameEventListener('click', 'document', removed);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.removeFrameEventListener('click', 'document', removed);

  const { events, callbacks } = load();

  assert.strictEqual(events.includes('disconnectEventListener:click'), false);
  assert.strictEqual(callbacks.includes('disconnectUICallback:leaveSession'), false);
});

test('should disconnect the event when its last listener is removed before connecting', () => {
  const { sdk, load } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.removeUICallback('leaveSession', noop);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.removeFrameEventListener('click', 'document', noop);

  const { events, callbacks } = load();

  assert.strictEqual(events.at(-1), 'disconnectEventListener:click');
  assert.strictEqual(callbacks.at(-1), 'disconnectUICallback:leaveSession');
});

test('should send each early tile action with the properties it was added with', () => {
  const { sdk, load, posted } = createRoom();
  const properties = { scope: 'all', label: 'Pin' };

  sdk.addTileAction('pin', properties, noop);
  properties.label = 'Share';
  sdk.addTileAction('share', properties, noop);
  load();

  const { tileActions } = posted.find((message) => message.type === 'connect').data;

  assert.deepStrictEqual(
    tileActions.map((item) => item.properties.label),
    ['Pin', 'Share']
  );
});
