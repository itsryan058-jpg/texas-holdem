'use strict';

// Player IDs are deliberately limited to Chinese characters, Latin letters and digits.
function normalizePlayerName(value) {
  const name = String(value ?? '');
  if (!name || name.length > 8 || !/^[A-Za-z0-9\u4e00-\u9fff]+$/.test(name)) return '';
  return name;
}

function fallbackPlayerName(existingNames) {
  const used = new Set(existingNames || []);
  for (let i = 1; i <= 8; i++) {
    const candidate = `玩家${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return '玩家8';
}

function resolveRoomIdentity(room, deviceId, requestedName) {
  const boundName = room.devices.get(deviceId);
  if (boundName && requestedName && requestedName !== boundName) {
    return { error: `这台设备在本房间已绑定昵称「${boundName}」，请使用相同昵称重新加入。` };
  }
  const name = boundName || requestedName || fallbackPlayerName(room.game.S.players.map(p => p.name));
  const ownerDevice = room.nameDevices.get(name);
  if (ownerDevice && ownerDevice !== deviceId) {
    return { error: '这个玩家 ID 已由另一台设备使用。请换一个 ID；原设备可使用原 ID 重新连接。' };
  }
  return { name };
}

function validDeviceId(value) {
  const id = String(value ?? '');
  return /^[a-f0-9]{32,64}$/i.test(id) ? id.toLowerCase() : '';
}

module.exports = { normalizePlayerName, fallbackPlayerName, resolveRoomIdentity, validDeviceId };
