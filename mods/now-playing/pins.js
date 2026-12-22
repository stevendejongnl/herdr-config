// Pinned playlists. Adapted from Spotify Mini (herdr-powertools, MIT, Copyright (c) 2026 Jeff Arese).

// Accept Spotify's Share link (including localized links) or a playlist URI.
// Keeping only the ID discards share/tracking parameters.
export function playlistId(link) {
  const value = String(link ?? "").trim();
  const uri = /^spotify:playlist:([A-Za-z0-9]{22})$/.exec(value);
  const web = /^https:\/\/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?playlist\/([A-Za-z0-9]{22})\/?(?:[?#][^\s]*)?$/.exec(value);
  return (uri ?? web)?.[1] ?? null;
}

export function readPins(text) {
  if (text === null) return [];
  const list = JSON.parse(text);
  const valid = (pin) => pin && typeof pin.name === "string" && pin.name.trim() && typeof pin.id === "string" && /^[A-Za-z0-9]{22}$/.test(pin.id);
  if (!Array.isArray(list) || !list.every(valid)) throw new Error("The pinned playlists file contains an invalid entry.");
  return list;
}

export function pinPlaylist(pins, name, link) {
  const id = playlistId(link);
  if (!id) throw new Error("Paste a Spotify playlist link or spotify:playlist: URI.");
  const trimmed = String(name ?? "").trim();
  if (!trimmed) throw new Error("Give the playlist a name.");
  if (pins.some((pin) => pin.id === id)) return pins.map((pin) => pin.id === id ? { id, name: trimmed } : pin);
  return [...pins, { id, name: trimmed }];
}
