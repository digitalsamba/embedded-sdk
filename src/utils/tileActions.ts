import type { TileActionProperties } from '../types';

export const TILE_ACTION_PROPERTIES = ['label', 'scope', 'icon'] as const;

// Only the fields the frame reads, and only simple values: one that cannot be cloned
// would make the whole `connect` message fail.
export const getSendableTileProperties = (properties: TileActionProperties) => {
  const { label, scope, icon } = properties ?? {};
  const sendable = { label, scope, icon };

  TILE_ACTION_PROPERTIES.forEach((key) => {
    const value: unknown = sendable[key];

    if (value !== null && ['object', 'function', 'symbol'].includes(typeof value)) {
      delete sendable[key];
    }
  });

  return sendable;
};
