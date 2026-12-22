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
