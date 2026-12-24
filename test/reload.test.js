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
    join: () =>
      onMessage({
        origin: ORIGIN,
        data: {
          DSPayload: {
            type: 'roomJoined',
            data: { users: {}, roomState: { media: {} }, permissionsMap: {}, features: {} },
          },
        },
      }),
    leave: () =>
      onMessage({
        origin: ORIGIN,
        data: { DSPayload: { type: 'UICallback', data: { name: 'leaveSession' } } },
      }),
    frameClick: () =>
      onMessage({
        origin: ORIGIN,
        data: {
          DSPayload: {
            type: 'documentEvent',
            data: { eventName: 'click', target: 'document', payload: '{}' },
          },
        },
      }),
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

test('should connect and restore a tile action whose label or icon cannot be cloned', () => {
  const { sdk, load, confirm, posted } = createRoom();
  const element = { $$typeof: Symbol('react.element') };
  posted.push = (message) => Array.prototype.push.call(posted, structuredClone(message));

  sdk.addTileAction('before-load', { scope: 'all', label: element }, noop);
  load();
  sdk.addTileAction('before-connected', { scope: 'all', label: 'Pin', icon: noop }, noop);
  confirm();
  sdk.addTileAction('after-connected', { scope: 'all', label: Symbol('pin') }, noop);
  load();

  const { tileActions } = posted.find((message) => message.type === 'connect').data;

  assert.deepStrictEqual(
    tileActions.map((item) => [item.name, item.properties]),
    [
      ['before-load', { scope: 'all', icon: undefined }],
      ['before-connected', { scope: 'all', label: 'Pin' }],
      ['after-connected', { scope: 'all', icon: undefined }],
    ]
  );
});

test('should send simple tile action values unchanged', () => {
  const { sdk, load, posted } = createRoom();

  sdk.addTileAction('pin', { scope: 'all', label: 5, icon: null }, noop);
  load();

  const { tileActions } = posted.find((message) => message.type === 'connect').data;

  assert.deepStrictEqual(tileActions[0].properties, { scope: 'all', label: 5, icon: null });
});

const reports = (posted) =>
  posted
    .filter((message) => message.type === 'repeatedRegistration')
    .map((message) => message.data);

test('should report different listeners on one event apart from the same listener added twice', () => {
  const { sdk, load, confirm, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addUICallback('leaveSession', () => {});
  sdk.addUICallback('leaveSession', () => {});
  load();
  confirm();
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addTileAction('pin', { scope: 'tile' }, noop);
  sdk.addTileAction('pin', { scope: 'tile' }, noop);

  assert.deepStrictEqual(reports(posted), [
    { method: 'addUICallback', sameListener: false, afterReload: false },
    { method: 'addFrameEventListener', sameListener: true, afterReload: false },
    { method: 'addTileAction', afterReload: false },
  ]);
});

test('should report what is registered again after a reload', () => {
  const { sdk, load, confirm, posted } = createRoom();

  sdk.on('connected', () => {
    sdk.addUICallback('leaveSession', noop);
    sdk.addFrameEventListener('click', 'document', () => {});
    sdk.addTileAction('pin', { scope: 'tile' }, noop);
  });
  load();
  confirm();
  assert.deepStrictEqual(reports(posted), []);
  load();
  confirm();

  assert.deepStrictEqual(reports(posted), [
    { method: 'addUICallback', sameListener: true, afterReload: true },
    { method: 'addFrameEventListener', sameListener: false, afterReload: true },
    { method: 'addTileAction', afterReload: true },
  ]);
});

['frameLoaded', 'connected', 'roomJoined'].forEach((event) => {
  test(`should call a listener once per event when it is registered on every ${event}`, () => {
    const { sdk, load, confirm, join, leave } = createRoom();
    const calls = [];
    const onLeave = () => calls.push('leave');

    sdk.on(event, () => sdk.addUICallback('leaveSession', onLeave));
    for (let page = 0; page < 3; page += 1) {
      load();
      confirm();
      join();
    }
    leave();

    assert.deepStrictEqual(calls, ['leave']);
  });
});

test('should call a listener once when the frame loads twice before connecting', () => {
  const { sdk, load, confirm, leave, posted } = createRoom();
  const calls = [];
  const onLeave = () => calls.push('leave');

  sdk.on('frameLoaded', () => sdk.addUICallback('leaveSession', onLeave));
  load();
  load();
  confirm();
  leave();

  assert.deepStrictEqual(calls, ['leave']);
  assert.deepStrictEqual(reports(posted), [
    { method: 'addUICallback', sameListener: true, afterReload: true },
  ]);
});

test('should call a listener once when it is added again right after another load call', () => {
  const { sdk, load, confirm, join, leave } = createRoom();
  const calls = [];
  const onLeave = () => calls.push('leave');

  for (let visit = 1; visit <= 3; visit += 1) {
    sdk.load();
    sdk.addUICallback('leaveSession', onLeave);
    load();
    confirm();
    join();
    leave();

    assert.strictEqual(calls.length, visit);
  }
});

test('should remove a listener with one call, however many times it was added', () => {
  const { sdk, load, confirm, join, leave, frameClick, posted } = createRoom();
  const calls = [];
  const onLeave = () => calls.push('leave');
  const onClick = () => calls.push('click');
  const register = () => {
    sdk.addUICallback('leaveSession', onLeave);
    sdk.addFrameEventListener('click', 'document', onClick);
  };

  register();
  register();
  load();
  confirm();
  join();
  register();
  sdk.removeUICallback('leaveSession', onLeave);
  sdk.removeFrameEventListener('click', 'document', onClick);
  leave();
  frameClick();

  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(
    posted.slice(-2).map((message) => message.type),
    ['disconnectUICallback', 'disconnectEventListener']
  );
});

test('should not report a repeat as one after a reload once the room is joined', () => {
  const { sdk, load, confirm, join, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  load();
  confirm();
  join();
  load();
  confirm();
  join();
  sdk.addUICallback('leaveSession', noop);

  assert.deepStrictEqual(reports(posted), [
    { method: 'addUICallback', sameListener: true, afterReload: false },
  ]);
});

test('should report a repeat after another load call as one after a reload', () => {
  const { sdk, load, confirm, join, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  load();
  confirm();
  join();
  sdk.load();
  sdk.addUICallback('leaveSession', noop);

  assert.deepStrictEqual(reports(posted), [
    { method: 'addUICallback', sameListener: true, afterReload: true },
  ]);
});

test('should call a listener once when it is added on every join without a reload', () => {
  const { sdk, load, confirm, join, leave, frameClick } = createRoom();
  const calls = [];
  const onLeave = () => calls.push('leave');
  const onClick = () => calls.push('click');

  sdk.on('roomJoined', () => {
    sdk.addUICallback('leaveSession', onLeave);
    sdk.addFrameEventListener('click', 'document', onClick);
  });
  load();
  confirm();

  for (let room = 0; room < 3; room += 1) {
    calls.length = 0;
    join();
    leave();
    frameClick();

    assert.deepStrictEqual(calls, ['leave', 'click']);
  }
});

test('should call every different listener of one event once, also after a reload', () => {
  const { sdk, load, confirm, leave } = createRoom();
  const calls = [];
  const shared = () => calls.push('shared');

  sdk.addUICallback('leaveSession', shared);
  sdk.addUICallback('leaveSession', shared);
  sdk.addUICallback('leaveSession', () => calls.push('other'));
  load();
  confirm();
  leave();
  load();
  confirm();
  leave();

  assert.deepStrictEqual(calls, ['shared', 'other', 'shared', 'other']);
});

test('should add a listener again after it was removed following a reload', () => {
  const { sdk, load, confirm, leave } = createRoom();
  const calls = [];
  const onLeave = () => calls.push('leave');

  sdk.addUICallback('leaveSession', onLeave);
  load();
  confirm();
  load();
  confirm();
  sdk.removeUICallback('leaveSession', onLeave);
  sdk.addUICallback('leaveSession', onLeave);
  leave();

  assert.deepStrictEqual(calls, ['leave']);
});

test('should not report when every name is registered once', () => {
  const { sdk, load, confirm, posted } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addTileAction('pin', { scope: 'tile' }, noop);
  sdk.addFrameEventListener('click', 'document', noop);
  load();
  confirm();

  assert.deepStrictEqual(reports(posted), []);
});

test('should not report a tile action that is added again with other properties', () => {
  const { sdk, load, confirm, posted } = createRoom();

  load();
  confirm();
  sdk.addTileAction('pin', { scope: 'all', label: 'Pin' }, noop);
  sdk.addTileAction('pin', { scope: 'all', label: 'Unpin' }, noop);

  assert.deepStrictEqual(reports(posted), []);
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

test('should still call the other listener when one of two is removed before connecting', () => {
  const { sdk, load, confirm, join, leave, frameClick } = createRoom();
  const calls = [];
  const callbackA = () => calls.push('callback A');
  const callbackB = () => calls.push('callback B');
  const clickA = () => calls.push('click A');
  const clickB = () => calls.push('click B');

  sdk.addUICallback('leaveSession', callbackA);
  sdk.addUICallback('leaveSession', callbackB);
  sdk.removeUICallback('leaveSession', callbackA);
  sdk.addFrameEventListener('click', 'document', clickA);
  sdk.addFrameEventListener('click', 'document', clickB);
  sdk.removeFrameEventListener('click', 'document', clickA);

  const { events, callbacks } = load();
  confirm();
  join();

  // The room applies the operations in order and only sends what is still connected.
  if (callbacks.at(-1) === 'connectUICallback:leaveSession') {
    leave();
  }
  if (events.at(-1) === 'connectEventListener:click') {
    frameClick();
  }

  assert.deepStrictEqual(calls, ['callback B', 'click B']);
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

test('should not restore registrations whose listeners were all removed at once', () => {
  const { sdk, load, confirm } = createRoom();

  sdk.addUICallback('leaveSession', noop);
  sdk.addFrameEventListener('click', 'document', noop);
  sdk.addTileAction('pin', { scope: 'all', label: 'Pin' }, noop);
  load();
  confirm();
  sdk.removeAllListeners();

  assert.deepStrictEqual(load(), { events: [], callbacks: [], tiles: [] });
});

test('should not restore a callback that was added without a listener', () => {
  const { sdk, load, confirm } = createRoom();

  load();
  confirm();
  assert.throws(() => sdk.addUICallback('leaveSession', undefined));

  assert.deepStrictEqual(load().callbacks, []);
});

test('should disconnect the event when another function is removed before connecting', () => {
  const { sdk, load, confirm } = createRoom();

  sdk.addUICallback('leaveSession', () => {});
  sdk.removeUICallback('leaveSession', () => {});
  sdk.addFrameEventListener('click', 'document', () => {});
  sdk.removeFrameEventListener('click', 'document', () => {});

  const { events, callbacks } = load();

  assert.strictEqual(events.at(-1), 'disconnectEventListener:click');
  assert.strictEqual(callbacks.at(-1), 'disconnectUICallback:leaveSession');

  confirm();

  assert.deepStrictEqual(load(), { events: [], callbacks: [], tiles: [] });
});

test('should keep the event connected when another function is removed after connecting', () => {
  const { sdk, load, confirm, posted } = createRoom();

  load();
  confirm();
  sdk.addUICallback('leaveSession', noop);
  sdk.removeUICallback('leaveSession', () => {});

  assert.strictEqual(
    posted.some((message) => message.type === 'disconnectUICallback'),
    false
  );
  assert.deepStrictEqual(load().callbacks, ['connectUICallback:leaveSession']);
});

test('should ignore removing a tile action that is not registered', () => {
  const { sdk, load, confirm, posted } = createRoom();

  sdk.removeTileAction('kick');
  assert.deepStrictEqual(load().tiles, []);
  confirm();
  sdk.addTileAction('kick', { scope: 'remote', label: 'Kick' }, noop);
  sdk.removeTileAction('kick');
  sdk.removeTileAction('kick');

  assert.strictEqual(posted.filter((message) => message.type === 'removeTileAction').length, 1);
});

test('should add and remove listeners when the events polyfill has no rawListeners', () => {
  const { prototype } = require('events');
  const { rawListeners } = prototype;
  delete prototype.rawListeners;

  try {
    const { sdk, load, confirm, leave, frameClick } = createRoom();
    const calls = [];
    const onLeave = () => calls.push('leave');
    const onClick = () => calls.push('click');

    sdk.addUICallback('leaveSession', onLeave);
    sdk.addUICallback('leaveSession', onLeave);
    sdk.addFrameEventListener('click', 'document', onClick);
    load();
    confirm();
    leave();
    frameClick();
    sdk.removeUICallback('leaveSession', onLeave);
    sdk.removeFrameEventListener('click', 'document', onClick);
    leave();
    frameClick();

    assert.deepStrictEqual(calls, ['leave', 'click']);
  } finally {
    prototype.rawListeners = rawListeners;
  }
});

test('should call only the new listener when another function was removed before connecting', () => {
  const { sdk, posted, load, confirm, leave, frameClick } = createRoom();
  const calls = [];

  sdk.addUICallback('leaveSession', () => calls.push('old callback'));
  sdk.removeUICallback('leaveSession', () => calls.push('old callback'));
  sdk.addFrameEventListener('click', 'document', () => calls.push('old listener'));
  sdk.removeFrameEventListener('click', 'document', () => calls.push('old listener'));
  load();
  confirm();
  posted.length = 0;

  sdk.addUICallback('leaveSession', () => calls.push('new callback'));
  sdk.addFrameEventListener('click', 'document', () => calls.push('new listener'));

  assert.deepStrictEqual(
    posted.map((message) => message.type),
    ['connectUICallback', 'connectEventListener']
  );

  leave();
  frameClick();
  assert.deepStrictEqual(calls, ['new callback', 'new listener']);

  load();
  confirm();
  calls.length = 0;
  leave();
  frameClick();
  assert.deepStrictEqual(calls, ['new callback', 'new listener']);
});
