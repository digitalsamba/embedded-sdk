import { EventEmitter } from 'events';
import { PermissionManager } from './utils/PermissionManager';
import {
  CONNECT_TIMEOUT,
  getDefaultStoredState,
  internalEvents,
  LayoutMode,
  PACKAGE_VERSION,
  PermissionTypes,
} from './utils/vars';
import { createWatchedProxy } from './utils/proxy';
import { getSendableTileProperties, TILE_ACTION_PROPERTIES } from './utils/tileActions';
import {
  AnyFn,
  BrandingOptionsConfig,
  CaptionsOptions,
  ConnectToFramePayload,
  EmbeddedInstance,
  FeatureFlag,
  InitialRoomSettings,
  InitOptions,
  InstanceProperties,
  MediaDeviceUpdatePayload,
  QueuedEventListener,
  QueuedUICallback,
  QueuedTileAction,
  ReceiveMessage,
  RoomJoinedPayload,
  SendMessage,
  Stored,
  StoredVBState,
  TileActionProperties,
  UICallbackName,
  UserId,
  UserTileType,
  VirtualBackgroundOptions,
  AddImageToWhiteboardOptions,
  TemplateParams,
  CreateWhiteboardOptions,
  AddCustomTileOptions,
  BroadcastOptions,
  SendMessageToCustomTileOptions,
  MobileScreenshareOptions,
  RegistrationMethod,
  RepeatedRegistration,
} from './types';

import {
  ALLOW_ATTRIBUTE_MISSING,
  INVALID_CONFIG,
  INVALID_URL,
  INSECURE_CONTEXT,
  RichError,
  UNKNOWN_TARGET,
} from './utils/errors';

export class DigitalSambaEmbedded extends EventEmitter implements EmbeddedInstance {
  initOptions: Partial<InitOptions>;

  templateParams?: TemplateParams;

  roomSettings: Partial<InitialRoomSettings> = {};

  savedIframeSrc: string = '';

  allowedOrigin: string = '*';

  connected: boolean = false;

  frame: HTMLIFrameElement = document.createElement('iframe');

  reportErrors: boolean = false;

  stored: Stored;

  permissionManager = new PermissionManager(this);

  queuedEventListeners: QueuedEventListener[] = [];

  queuedUICallbacks: QueuedUICallback[] = [];

  queuedTileActions: QueuedTileAction[] = [];

  private tileActionListeners: Record<string, AnyFn> = {};

  private confirmationTimeout?: number;

  // How many queued items the last `connect` message carried, so items queued
  // after it can be sent once the frame confirms the connection.
  private sentQueueLengths = { eventListeners: 0, UICallbacks: 0, tileActions: 0 };

  // The queues above are emptied on the first connection, so a reloaded frame
  // gets what is registered now from these.
  private registeredEventListeners = new Map<string, QueuedEventListener>();

  private registeredUICallbacks = new Map<string, QueuedUICallback>();

  private registeredTileActions = new Map<string, QueuedTileAction>();

  private customTiles: Record<string, AddCustomTileOptions> = {};

  // What the SDK restored after a reload, to report a registration repeated because of it.
  // Emptied after `roomJoined`: a later repeat has another cause.
  private restoredEvents = new Set<string>();

  private repeatedRegistrations = new Map<string, RepeatedRegistration>();

  // `connected` stays true during a reload, so this marks a loaded page that has not confirmed yet.
  private awaitingConfirmation = false;

  constructor(
    options: Partial<InitOptions> = {},
    instanceProperties: Partial<InstanceProperties> = {},
    loadImmediately = true
  ) {
    super();
    console.log(`SDK Version: ${PACKAGE_VERSION}`);

    this.stored = getDefaultStoredState();

    this.stored.roomState = createWatchedProxy(
      { ...this.stored.roomState },
      this.emitRoomStateUpdated
    );

    if (!window.isSecureContext) {
      this.logError(INSECURE_CONTEXT);
    }

    this.initOptions = options;
    this.templateParams = options.templateParams;
    this.prepareRoomSettings(options.roomSettings || {});

    this.reportErrors = instanceProperties.reportErrors || false;

    this.frame.allow = 'camera; microphone; display-capture; autoplay;';
    this.frame.setAttribute('allowFullscreen', 'true');

    this.mountFrame(loadImmediately);

    if (loadImmediately) {
      this.load(instanceProperties);
    } else {
      this.frame.style.display = 'none';
    }

    window.addEventListener('message', this.onMessage);

    this.setupInternalEventListeners();
  }

  static createControl = (
    initOptions: Partial<InitOptions>,
    instanceProperties: InstanceProperties = {}
  ) => new this(initOptions, instanceProperties, false);

  private mountFrame = (loadImmediately: boolean) => {
    const { url, frame, root } = this.initOptions;

    if (root) {
      root.appendChild(this.frame);
    } else if (frame) {
      this.frame = frame;

      if (!frame.allow) {
        this.logError(ALLOW_ATTRIBUTE_MISSING);
      }
    } else {
      document.body.appendChild(this.frame);
    }

    if (url || (this.frame.src && this.frame.src !== window.location.href)) {
      try {
        let origString = url || this.frame.src;

        if (!origString.includes('https://')) {
          origString = `https://${origString}`;
        }

        const frameSrc = new URL(origString).toString();

        this.frame.src = frameSrc;
        this.savedIframeSrc = frameSrc;
      } catch {
        this.logError(INVALID_URL);
      }
    }

    if (!loadImmediately) {
      this.savedIframeSrc = this.frame.src;
      this.frame.src = '';
    }
  };

  load = (instanceProperties: InstanceProperties = {}) => {
    // Partners often register again right after this call, before the frame loads.
    // Reported as `afterReload`.
    if (this.connected) {
      this.rememberRestored();
    }

    this.reportErrors = instanceProperties.reportErrors || false;

    this.setFrameSrc();

    this.applyFrameProperties(instanceProperties);

    this.frame.style.display = 'block';
  };

  private prepareRoomSettings = async (settings: Partial<InitialRoomSettings>) => {
    if (settings.appLanguage) {
      this.stored.roomState.appLanguage = settings.appLanguage;
    }

    if (settings.initials) {
      try {
        settings.initials = settings.initials.trim();
      } catch {
        settings.initials = undefined;
      }
    }

    this.roomSettings = settings;
  };

  private onMessage = (event: MessageEvent<ReceiveMessage>) => {
    if (event.origin !== this.allowedOrigin) {
      // ignore messages from other sources;
      return;
    }

    const message = event.data.DSPayload;

    if (!message) {
      return;
    }

    if (message.type) {
      // Handle the connection before any listener runs, so partner `connected` and `*`
      // listeners already see a connected instance.
      if (message.type === 'connected') {
        this.onConnected();
      }

      if (internalEvents[message.type]) {
        this.handleInternalMessage(event.data);
      } else {
        this._emit(message.type, message);
      }
    }
  };

  addFrameEventListener = (
    eventName: string,
    target: 'document' | 'window',
    listener: (...args: any[]) => void
  ) => {
    const customEventName = `frameEvent_${eventName}_${target}`;

    if (!this.registeredEventListeners.has(customEventName)) {
      this.dropDisconnectedListeners(customEventName);
    }

    const registration: QueuedEventListener = {
      operation: 'connectEventListener',
      event: eventName,
      target,
    };

    this.registeredEventListeners.set(customEventName, registration);

    if (this.connected) {
      if (!this.listenerCount(customEventName)) {
        this.sendMessage({ type: 'connectEventListener', data: { eventName, target } });
      }
    } else {
      this.queuedEventListeners.push(registration);
    }

    this.addRegisteredListener('addFrameEventListener', customEventName, listener);
  };

  removeFrameEventListener = (
    eventName: string,
    target: 'document' | 'window',
    listener: (...args: any[]) => void
  ) => {
    const customEventName = `frameEvent_${eventName}_${target}`;

    if (!this.removeRegisteredListener(customEventName, listener)) {
      return;
    }

    this.registeredEventListeners.delete(customEventName);
    this.restoredEvents.delete(customEventName);

    if (this.connected) {
      this.sendMessage({ type: 'disconnectEventListener', data: { eventName, target } });
    } else {
      this.queuedEventListeners.push({
        operation: 'disconnectEventListener',
        event: eventName,
        target,
      });
    }
  };

  addUICallback = (name: UICallbackName, listener: (...args: any[]) => void) => {
    const customEventName = `UICallback_${name}`;

    if (!this.registeredUICallbacks.has(customEventName)) {
      this.dropDisconnectedListeners(customEventName);
    }

    const registration: QueuedUICallback = { operation: 'connectUICallback', name };

    this.registeredUICallbacks.set(customEventName, registration);

    if (this.connected) {
      if (!this.listenerCount(customEventName)) {
        this.sendMessage({ type: 'connectUICallback', data: { name } });
      }
    } else {
      this.queuedUICallbacks.push(registration);
    }

    this.addRegisteredListener('addUICallback', customEventName, listener);
  };

  removeUICallback = (name: UICallbackName, listener: AnyFn) => {
    const customEventName = `UICallback_${name}`;

    if (!this.removeRegisteredListener(customEventName, listener)) {
      return;
    }

    this.registeredUICallbacks.delete(customEventName);
    this.restoredEvents.delete(customEventName);

    if (this.connected) {
      this.sendMessage({ type: 'disconnectUICallback', data: { name } });
    } else {
      this.queuedUICallbacks.push({
        operation: 'disconnectUICallback',
        name,
      });
    }
  };

  addTileAction = (name: string, properties: TileActionProperties, listener: AnyFn) => {
    const customEventName = `tileAction_${name}`;

    if (this.tileActionListeners[name]) {
      // Adding it again with other properties is how a tile action gets updated.
      if (this.hasSameTileAction(name, properties)) {
        this.reportRepeatedRegistration({
          method: 'addTileAction',
          afterReload: this.restoredEvents.has(customEventName),
        });
      }

      this.removeTileAction(name);
    }

    const tileAction: QueuedTileAction = {
      operation: 'addTileAction',
      name,
      properties: getSendableTileProperties(properties),
    };

    this.tileActionListeners[name] = (data) => listener(data);

    if (this.connected) {
      this.sendMessage({
        type: 'addTileAction',
        data: { name, properties: tileAction.properties },
      });
    } else {
      this.queuedTileActions.push(tileAction);
    }

    this.registeredTileActions.set(customEventName, tileAction);

    this.on(customEventName, this.tileActionListeners[name]);
  };

  removeTileAction = (name: string) => {
    if (!this.tileActionListeners[name]) {
      return;
    }

    const customEventName = `tileAction_${name}`;

    this.off(customEventName, this.tileActionListeners[name]);

    delete this.tileActionListeners[name];
    this.registeredTileActions.delete(customEventName);
    this.restoredEvents.delete(customEventName);

    if (this.connected) {
      this.sendMessage({ type: 'removeTileAction', data: { name } });
    } else {
      this.queuedTileActions.push({
        operation: 'removeTileAction',
        name,
      });
    }
  };

  addCustomTile = (options: AddCustomTileOptions) => {
    const tile = { ...options, position: options?.position ?? 'first' };

    this.sendMessage({ type: 'addCustomTile', data: tile });

    if (!this.connected) {
      return;
    }

    // The room moves a tile to the end when its position changes, so the order has to follow.
    if (this.customTiles[tile.name]?.position !== tile.position) {
      delete this.customTiles[tile.name];
    }

    this.customTiles[tile.name] = tile;
  };

  removeCustomTile = (name: string) => {
    delete this.customTiles[name];

    this.sendMessage({
      type: 'removeCustomTile',
      data: { name },
    });
  };

  sendMessageToCustomTile = (options: SendMessageToCustomTileOptions) => {
    this.sendMessage({
      type: 'sendMessageToCustomTile',
      data: options,
    });
  };

  private setupInternalEventListeners = () => {
    this.on('userJoined', (event) => {
      const { user, type } = event.data;

      this.stored.users[user.id] = {
        ...user,
        kind: type,
      };

      if (type === 'local') {
        this.stored.userId = user.id;
      }

      this.emitUsersUpdated();
    });

    this.on('userLeft', (event) => {
      if (event.data?.user?.id) {
        delete this.stored.users[event.data.user.id];
      }

      this.emitUsersUpdated();
    });

    this.on(
      'appLanguageChanged',
      ({
        data,
      }: {
        data: {
          language: string;
        };
      }) => {
        this.stored.roomState.appLanguage = data.language;
      }
    );

    this.on('permissionsChanged', (event) => {
      if (this.stored.users[this.stored.userId]) {
        let modifiedPermissions: string[] = [
          ...(this.stored.users[this.stored.userId].dynamicPermissions || []),
        ];

        Object.entries<boolean>(event.data).forEach(([permission, enabled]) => {
          if (enabled && !modifiedPermissions.includes(permission)) {
            modifiedPermissions.push(permission);
          }

          if (!enabled) {
            modifiedPermissions = modifiedPermissions.filter(
              (userPermission) => userPermission !== permission
            );
          }
        });

        this.stored.users[this.stored.userId].dynamicPermissions =
          modifiedPermissions as PermissionTypes[];
      }
    });

    this.on('roleChanged', (event) => {
      const { userId, to } = event.data;

      if (this.stored.users[userId]) {
        this.stored.users[userId].role = to;
      }
    });

    this.on('activeSpeakerChanged', (event) => {
      this.stored.activeSpeaker = event.data?.user?.id;
    });

    this.on('videoEnabled', (event) => {
      if (event.data?.type === 'local') {
        this.stored.roomState.media.videoEnabled = true;
      }
    });

    this.on('videoDisabled', (event) => {
      if (event.data?.type === 'local') {
        this.stored.roomState.media.videoEnabled = false;
      }
    });

    this.on('audioEnabled', (event) => {
      if (event.data?.type === 'local') {
        this.stored.roomState.media.audioEnabled = true;
      }
    });

    this.on('audioDisabled', (event) => {
      if (event.data?.type === 'local') {
        this.stored.roomState.media.audioEnabled = false;
      }
    });

    this.on('layoutModeChanged', (event) => {
      this.stored.roomState.layout.mode = event.data.mode;
    });

    this.on('captionsSpokenLanguageChanged', (event) => {
      this.stored.roomState.captionsState.spokenLanguage = event.data.language;
    });

    this.on('captionsEnabled', () => {
      this.stored.roomState.captionsState.showCaptions = true;
    });

    this.on('captionsDisabled', () => {
      this.stored.roomState.captionsState.showCaptions = false;
    });

    this.on('captionsFontSizeChanged', (event) => {
      this.stored.roomState.captionsState.fontSize = event.data.fontSize;
    });

    this.on('virtualBackgroundChanged', (event) => {
      const { type, value, enforced, name } = event.data.virtualBackgroundConfig;

      this.stored.roomState.virtualBackground = {
        enabled: true,
        type,
        value,
        name,
        enforced,
      };
    });

    this.on('virtualBackgroundDisabled', (event) => {
      this.stored.roomState.virtualBackground = {
        enabled: false,
      };
    });

    this.on('localTileMinimized', () => {
      this.stored.roomState.layout.localTileMinimized = true;
    });

    this.on('localTileMaximized', () => {
      this.stored.roomState.layout.localTileMinimized = false;
    });

    this.on('userMaximized', ({ data }) => {
      this.stored.roomState.layout.content = {
        userId: data.userId,
        type: data.type,
      };

      this.stored.roomState.layout.contentMode = data.mode;
    });

    this.on('userMinimized', () => {
      this.stored.roomState.layout.content = undefined;

      this.stored.roomState.layout.contentMode = undefined;
    });
  };

  private _emit = (eventName: string | symbol, ...args: any[]) => {
    this.emit('*', ...args);

    return this.emit(eventName, ...args);
  };

  private handleInternalMessage = async (event: ReceiveMessage) => {
    const message = event.DSPayload;

    switch (message.type) {
      case 'roomJoined': {
        const { users, roomState, activeSpeaker, permissionsMap, features } =
          message.data as RoomJoinedPayload;

        this.stored.users = { ...this.stored.users, ...users };

        this.stored.roomState = createWatchedProxy(
          {
            ...this.stored.roomState,
            ...roomState,
            media: {
              ...this.stored.roomState.media,
              ...roomState.media,
            },
          },
          this.emitRoomStateUpdated
        );

        this.stored.activeSpeaker = activeSpeaker;

        this.stored.features = createWatchedProxy({ ...features }, this.emitFeatureSetUpdated);

        this.permissionManager.permissionsMap = permissionsMap;

        this.emitUsersUpdated();
        this.emitFeatureSetUpdated();
        this.emitRoomStateUpdated();

        this._emit('roomJoined', { type: 'roomJoined' });

        this.restoredEvents.clear();
        break;
      }
      case 'documentEvent': {
        const { eventName, target, payload } = message.data as any;

        const customEventName = `frameEvent_${eventName}_${target}`;

        this._emit(customEventName, JSON.parse(payload));
        break;
      }

      case 'UICallback': {
        const { name } = message.data as any;

        const customEventName = `UICallback_${name}`;

        this._emit(customEventName, {});

        break;
      }

      case 'tileAction': {
        const { name, source } = message.data as any;
        const customEventName = `tileAction_${name}`;

        this._emit(customEventName, source);

        break;
      }

      case 'userLeftBatch': {
        const userIds = (message.data as any)?.userIds;

        if (userIds) {
          for (const userId of userIds) {
            const user = { ...this.stored.users[userId] };

            this._emit('userLeft', {
              type: 'userLeft',
              data: {
                user,
              },
            });

            delete this.stored.users[userId];
          }

          this.emitUsersUpdated();
        }

        break;
      }

      case 'internalMediaDeviceChanged': {
        const data = message.data as MediaDeviceUpdatePayload;
        const devices = data.availableDevices || [];

        const matchingDevice = devices.find(
          (device: { kind: string; label: string; deviceId?: string }) =>
            device.kind === data.kind && device.label === data.label
        );

        if (matchingDevice) {
          const previousDeviceLabel = this.stored.roomState.media.activeDevices[data.kind];

          this._emit('mediaDeviceChanged', {
            type: 'mediaDeviceChanged',
            data: {
              previousDeviceLabel,
              label: matchingDevice.label,
              kind: matchingDevice.kind,
              availableDevices: devices,
            },
          });

          this.stored.roomState.media.activeDevices[data.kind] = data.label;
        }

        break;
      }

      default: {
        break;
      }
    }
  };

  private emitUsersUpdated = () => {
    this._emit('usersUpdated', { type: 'usersUpdated', data: { users: this.listUsers() } });
  };

  private emitRoomStateUpdated = () => {
    this._emit('roomStateUpdated', { type: 'roomStateUpdated', data: { state: this.roomState } });
  };

  private emitFeatureSetUpdated = () => {
    this._emit('featureSetUpdated', {
      type: 'featureSetUpdated',
      data: { state: this.stored.features },
    });
  };

  private setFrameSrc = () => {
    let url = this.savedIframeSrc;

    const { cname, team, room, token } = this.initOptions;

    if (team && room) {
      url = `https://${team}.digitalsamba.com/${room}`;
    }

    if (cname && room) {
      url = `https://${cname}/${room}`;
    }

    if (url) {
      const urlObj = new URL(url);

      urlObj.searchParams.append('dsEmbedFrame', 'true');

      if (token) {
        urlObj.searchParams.append('token', token);
      }

      url = urlObj.toString();
    }

    if (url) {
      this.frame.src = url;
    } else {
      if (!this.initOptions.url) {
        this.logError(INVALID_CONFIG);
      }

      return;
    }

    const allowedURL = new URL(this.frame.src);

    this.allowedOrigin = allowedURL.origin;

    this.frame.onload = () => {
      if (this.connected || this.awaitingConfirmation) {
        this.rememberRestored();
      }

      this.awaitingConfirmation = true;

      this._emit('frameLoaded', { type: 'frameLoaded' });
      this.checkTarget();
    };
  };

  private async checkTarget() {
    // Already connected means the frame loaded again (a reload inside it, or another `load()`):
    // the new page starts empty, so it gets everything registered, not the emptied queues.
    const registrations = this.connected
      ? {
          eventListeners: this.getRestorable(this.registeredEventListeners),
          UICallbacks: this.getRestorable(this.registeredUICallbacks),
          tileActions: this.getRestorable(this.registeredTileActions),
        }
      : {
          eventListeners: [...this.queuedEventListeners],
          UICallbacks: [...this.queuedUICallbacks],
          tileActions: [...this.queuedTileActions],
        };

    const payload: ConnectToFramePayload = { ...this.roomSettings, ...registrations };

    // The queues are kept until the frame confirms the connection, so a repeated
    // `connect` (the frame loading again first) still carries everything.
    this.sentQueueLengths = {
      eventListeners: payload.eventListeners.length,
      UICallbacks: payload.UICallbacks.length,
      tileActions: payload.tileActions.length,
    };

    this.sendMessage({ type: 'connect', data: payload });

    clearTimeout(this.confirmationTimeout);
    this.confirmationTimeout = window.setTimeout(() => {
      this.logError(UNKNOWN_TARGET);
    }, CONNECT_TIMEOUT);

    // Not in onConnected: `connected` reaches every instance on the page, also one that no longer
    // owns the frame.
    Object.values(this.customTiles).forEach((tile) => {
      try {
        this.sendMessage({ type: 'addCustomTile', data: tile });
      } catch (error) {
        // Not logError: with `reportErrors` it throws, and the tiles after this one would be lost.
        console.error(error);
      }
    });
  }

  private onConnected() {
    this.connected = true;
    this.awaitingConfirmation = false;
    clearTimeout(this.confirmationTimeout);

    // Items queued after the `connect` message went out were not part of it
    const eventListeners = this.queuedEventListeners.slice(this.sentQueueLengths.eventListeners);
    const UICallbacks = this.queuedUICallbacks.slice(this.sentQueueLengths.UICallbacks);
    const tileActions = this.queuedTileActions.slice(this.sentQueueLengths.tileActions);

    this.queuedEventListeners = [];
    this.queuedUICallbacks = [];
    this.queuedTileActions = [];
    this.sentQueueLengths = { eventListeners: 0, UICallbacks: 0, tileActions: 0 };

    eventListeners.forEach(({ operation, event, target }) => {
      this.sendMessage({ type: operation, data: { eventName: event, target } });
    });

    UICallbacks.forEach(({ operation, name }) => {
      this.sendMessage({ type: operation, data: { name } });
    });

    tileActions.forEach(({ operation, name, properties }) => {
      this.sendMessage({
        type: operation,
        data: operation === 'addTileAction' ? { name, properties } : { name },
      });
    });

    this.setTemplateParams(this.templateParams);

    this.repeatedRegistrations.forEach(this.sendRepeatedRegistration);
  }

  private hasSameTileAction(name: string, properties: TileActionProperties) {
    const registered = this.registeredTileActions.get(`tileAction_${name}`)?.properties;

    return TILE_ACTION_PROPERTIES.every((key) => registered?.[key] === properties?.[key]);
  }

  // Partners can also drop listeners with `off` or `removeAllListeners`, which the maps do not see.
  private getRestorable<T>(registered: Map<string, T>) {
    return [...registered]
      .filter(([eventName]) => this.listenerCount(eventName))
      .map(([, registration]) => registration);
  }

  private rememberRestored() {
    this.restoredEvents = new Set([
      ...this.registeredEventListeners.keys(),
      ...this.registeredUICallbacks.keys(),
      ...this.registeredTileActions.keys(),
    ]);
  }

  private addRegisteredListener(method: RegistrationMethod, eventName: string, listener: AnyFn) {
    const current = this.listeners(eventName);
    const sameListener = current.includes(listener);

    if (current.length) {
      this.reportRepeatedRegistration({
        method,
        sameListener,
        afterReload: this.restoredEvents.has(eventName),
      });
    }

    // Like `addEventListener`: partners who register again on every load or join
    // would otherwise get one more call each time.
    if (!sameListener) {
      this.on(eventName, listener);
    }
  }

  // Removing a different function before connecting disconnects the event but leaves its listeners.
  // They must not come back when the event is connected again for a new listener.
  private dropDisconnectedListeners(eventName: string) {
    if (this.connected) {
      this.removeAllListeners(eventName);
    }
  }

  // Returns whether the event has to be disconnected in the frame.
  private removeRegisteredListener(eventName: string, listener: AnyFn) {
    const wasRegistered = this.listeners(eventName).includes(listener);

    this.off(eventName, listener);

    // Partners who remove a new inline function before connecting rely on it to disconnect the event.
    if (!this.connected && !wasRegistered) {
      return true;
    }

    return !this.listenerCount(eventName);
  }

  private reportRepeatedRegistration(registration: RepeatedRegistration) {
    const key = JSON.stringify(registration);

    if (this.repeatedRegistrations.has(key)) {
      return;
    }

    this.repeatedRegistrations.set(key, registration);

    // Until the frame confirms, onConnected is the one to send it.
    if (!this.awaitingConfirmation) {
      this.sendRepeatedRegistration(registration);
    }
  }

  private sendRepeatedRegistration = (registration: RepeatedRegistration) => {
    this.sendMessage({ type: 'repeatedRegistration', data: registration });
  };

  private sendMessage<G>(message: SendMessage<G>) {
    if (this.frame.contentWindow) {
      if (!this.connected && message.type !== 'connect') {
        return;
      }

      this.frame.contentWindow.postMessage(message, {
        targetOrigin: this.allowedOrigin,
      });
    }
  }

  private logError = (error: RichError) => {
    if (this.reportErrors) {
      throw error;
    } else {
      console.error(error);
    }
  };

  private applyFrameProperties = (instanceProperties: Partial<InstanceProperties>) => {
    if (instanceProperties.frameAttributes) {
      // TODO: only allow specific attrs here; This is a heck to support
      Object.entries(instanceProperties.frameAttributes).forEach(([attr, value]) => {
        if (value !== null && typeof value !== 'undefined') {
          this.frame.setAttribute(attr, value.toString());
        } else {
          this.frame.removeAttribute(attr);
        }
      });
    }

    if (instanceProperties.reportErrors) {
      this.reportErrors = true;
    }
  };

  private setTemplateParams = (params?: TemplateParams) => {
    if (params && Object.keys(params).length > 0) {
      this.sendMessage({ type: 'setTemplateParams', data: params });
    }
  };

  // getters
  get roomState() {
    return this.stored.roomState;
  }

  get localUser() {
    return this.stored.users[this.stored.userId];
  }

  get features() {
    return this.stored.features;
  }

  featureEnabled(feature: FeatureFlag) {
    return !!this.stored.features[feature];
  }

  // commands
  enableVideo = () => {
    this.roomSettings.videoEnabled = true;

    this.sendMessage({ type: 'enableVideo' });
  };

  disableVideo = () => {
    this.roomSettings.videoEnabled = false;

    this.sendMessage({ type: 'disableVideo' });
  };

  toggleVideo = (enable?: boolean) => {
    if (typeof enable === 'undefined') {
      this.sendMessage({ type: 'toggleVideo' });
    } else if (enable) {
      this.enableVideo();
    } else {
      this.disableVideo();
    }
  };

  enableAudio = () => {
    this.roomSettings.audioEnabled = true;
    this.sendMessage({ type: 'enableAudio' });
  };

  disableAudio = () => {
    this.roomSettings.audioEnabled = false;
    this.sendMessage({ type: 'disableAudio' });
  };

  toggleAudio = (enable?: boolean) => {
    if (typeof enable === 'undefined') {
      this.sendMessage({ type: 'toggleAudio' });
    } else if (enable) {
      this.enableAudio();
    } else {
      this.disableAudio();
    }
  };

  openLibraryFile = (id: string) => {
    this.sendMessage({ type: 'openLibraryFile', data: { id } });
  };

  closeLibraryFile = (id?: string) => {
    this.sendMessage({ type: 'closeLibraryFile', data: { id } });
  };

  toggleLibraryFile = (id?: string, show?: boolean) => {
    this.sendMessage({ type: 'toggleLibraryFile', data: { id, show } });
  };

  createWhiteboard = (options: CreateWhiteboardOptions) => {
    this.sendMessage({ type: 'createWhiteboard', data: options });
  };

  openWhiteboard = (id?: string) => {
    this.sendMessage({ type: 'openWhiteboard', data: { id } });
  };

  closeWhiteboard = (id?: string) => {
    this.sendMessage({ type: 'closeWhiteboard', data: { id } });
  };

  toggleWhiteboard = (show?: boolean, id?: string) => {
    this.sendMessage({ type: 'toggleWhiteboard', data: { show, id } });
  };

  addImageToWhiteboard = (options: AddImageToWhiteboardOptions) => {
    this.sendMessage({ type: 'addImageToWhiteboard', data: options || {} });
  };

  startScreenshare = () => {
    this.sendMessage({ type: 'startScreenshare' });
  };

  stopScreenshare = () => {
    this.sendMessage({ type: 'stopScreenshare' });
  };

  startRecording = () => {
    this.sendMessage({ type: 'startRecording' });
  };

  stopRecording = () => {
    this.sendMessage({ type: 'stopRecording' });
  };

  addRecordingBookmark = (bookmark: string) => {
    this.sendMessage({ type: 'addRecordingBookmark', data: { bookmark } });
  };

  startRestreaming = () => {
    this.sendMessage({ type: 'startRestreaming' });
  };

  stopRestreaming = () => {
    this.sendMessage({ type: 'stopRestreaming' });
  };

  showToolbar = () => {
    this.roomSettings.showToolbar = true;
    this.stored.roomState.layout.showToolbar = true;
    this.sendMessage({ type: 'showToolbar' });
  };

  hideToolbar = () => {
    this.roomSettings.showToolbar = false;
    this.stored.roomState.layout.showToolbar = false;
    this.sendMessage({ type: 'hideToolbar' });
  };

  showTopbar = () => {
    this.roomSettings.showTopbar = true;
    this.stored.roomState.layout.showTopbar = true;
    this.sendMessage({ type: 'showTopbar' });
  };

  hideTopbar = () => {
    this.roomSettings.showTopbar = false;
    this.stored.roomState.layout.showTopbar = false;
    this.sendMessage({ type: 'hideTopbar' });
  };

  toggleTopbar = (show?: boolean) => {
    if (typeof show === 'undefined') {
      this.roomSettings.showTopbar = !this.roomSettings.showTopbar;
      this.stored.roomState.layout.showTopbar = !this.stored.roomState.layout.showTopbar;
      this.sendMessage({ type: 'toggleTopbar' });
    } else if (show) {
      this.showTopbar();
    } else {
      this.hideTopbar();
    }
  };

  changeToolbarPosition = (side: 'left' | 'right' | 'bottom') => {
    this.sendMessage({ type: 'changeToolbarPosition', data: side });
  };

  changeBrandingOptions = (brandingOptionsConfig: Partial<BrandingOptionsConfig>) => {
    this.sendMessage({ type: 'changeBrandingOptions', data: brandingOptionsConfig });
  };

  changeLayoutMode = (mode: LayoutMode) => {
    this.roomSettings.layoutMode = mode;

    this.sendMessage({ type: 'changeLayoutMode', data: mode });
  };

  leaveSession = () => {
    this.sendMessage({ type: 'leaveSession' });
  };

  endSession = (requireConfirmation = true) => {
    this.sendMessage({ type: 'endSession', data: requireConfirmation });
  };

  toggleToolbar = (show?: boolean) => {
    if (typeof show === 'undefined') {
      this.stored.roomState.layout.showToolbar = !this.stored.roomState.layout.showToolbar;
      this.sendMessage({ type: 'toggleToolbar' });
    } else if (show) {
      this.showToolbar();
    } else {
      this.hideToolbar();
    }
  };

  requestToggleAudio = (userId: UserId, shouldMute?: boolean) => {
    if (typeof shouldMute === 'undefined') {
      this.sendMessage({ type: 'requestToggleAudio', data: userId });
    } else if (shouldMute) {
      this.requestMute(userId);
    } else {
      this.requestUnmute(userId);
    }
  };

  requestMute = (userId: UserId) => {
    this.sendMessage({ type: 'requestMute', data: userId });
  };

  requestUnmute = (userId: UserId) => {
    this.sendMessage({ type: 'requestUnmute', data: userId });
  };

  removeUser = (userId: UserId) => {
    this.sendMessage({ type: 'removeUser', data: userId });
  };

  listUsers = () => Object.values(this.stored.users);

  getUser = (userId: UserId) => this.stored.users?.[userId];

  showCaptions = () => {
    this.roomSettings.showCaptions = true;
    this.sendMessage({ type: 'showCaptions' });
  };

  hideCaptions = () => {
    this.roomSettings.showCaptions = false;
    this.sendMessage({ type: 'hideCaptions' });
  };

  toggleCaptions = (show?: boolean) => {
    if (typeof show === 'undefined') {
      this.sendMessage({ type: 'toggleCaptions' });
    } else if (show) {
      this.showCaptions();
    } else {
      this.hideCaptions();
    }
  };

  configureCaptions = (options: Partial<CaptionsOptions>) => {
    this.sendMessage({ type: 'configureCaptions', data: options || {} });
  };

  raiseHand = () => {
    this.sendMessage({ type: 'raiseHand' });
  };

  lowerHand = (target?: UserId) => {
    this.sendMessage({ type: 'lowerHand', data: target });
  };

  allowBroadcast = (options: UserId | BroadcastOptions) => {
    this.sendMessage({ type: 'allowBroadcast', data: options });
  };

  disallowBroadcast = (userId: UserId) => {
    this.sendMessage({ type: 'disallowBroadcast', data: userId });
  };

  allowScreenshare = (userId: UserId) => {
    this.sendMessage({ type: 'allowScreenshare', data: userId });
  };

  disallowScreenshare = (userId: UserId) => {
    this.sendMessage({ type: 'disallowScreenshare', data: userId });
  };

  configureVirtualBackground = (options: VirtualBackgroundOptions) => {
    this.roomSettings.virtualBackground = options;
    const optionsToState: StoredVBState = {
      enabled: true,
      type: undefined,
      value: '',
      enforced: options.enforce,
      thumbnailUrl: options.thumbnailUrl,
    };

    const vbOptions: ('blur' | 'image' | 'imageUrl' | 'video' | 'videoUrl')[] = [
      'blur',
      'image',
      'imageUrl',
      'video',
      'videoUrl',
    ];

    vbOptions.forEach((value) => {
      if (options[value]) {
        optionsToState.type = value;
        optionsToState.value = options[value]!;
      }
    });

    this.sendMessage({ type: 'configureVirtualBackground', data: options || {} });
  };

  enableVirtualBackground = (options: VirtualBackgroundOptions) =>
    this.configureVirtualBackground(options);

  disableVirtualBackground = () => {
    this.roomSettings.virtualBackground = undefined;

    this.sendMessage({ type: 'disableVirtualBackground' });
  };

  muteFrame = () => {
    this.roomSettings.muteFrame = true;
    this.stored.roomState.frameMuted = true;
    this.sendMessage({ type: 'muteFrame' });
  };

  unmuteFrame = () => {
    this.roomSettings.muteFrame = false;
    this.stored.roomState.frameMuted = false;
    this.sendMessage({ type: 'unmuteFrame' });
  };

  toggleMuteFrame = (mute?: boolean) => {
    if (typeof mute === 'undefined') {
      this.roomSettings.muteFrame = !this.roomSettings.muteFrame;
      this.stored.roomState.frameMuted = !this.stored.roomState.frameMuted;

      this.sendMessage({ type: 'toggleMuteFrame' });
    } else if (mute) {
      this.muteFrame();
    } else {
      this.unmuteFrame();
    }
  };

  minimizeLocalTile = () => {
    this.sendMessage({ type: 'minimizeLocalTile' });
  };

  maximizeLocalTile = () => {
    this.sendMessage({ type: 'maximizeLocalTile' });
  };

  pinUser = (userId: UserId, tile: UserTileType = 'media') => {
    this.sendMessage({ type: 'pinUser', data: { tile, userId } });
  };

  unpinUser = () => {
    this.minimizeContent();
  };

  maximizeUser = (userId: UserId, tile: UserTileType = 'media') => {
    this.sendMessage({ type: 'maximizeUser', data: { tile, userId } });
  };

  minimizeUser = () => {
    this.minimizeContent();
  };

  minimizeContent = () => {
    this.sendMessage({ type: 'minimizeContent' });
  };

  changeRole = (userId: UserId, role: string) => {
    this.sendMessage({ type: 'changeRole', data: { userId, role } });
  };

  startMobileScreenshare = (data: MobileScreenshareOptions) => {
    this.sendMessage({ type: 'startMobileScreenshare', data });
  };

  stopMobileScreenshare = (data: MobileScreenshareOptions) => {
    this.sendMessage({ type: 'stopMobileScreenshare', data });
  };
}

export default DigitalSambaEmbedded;
