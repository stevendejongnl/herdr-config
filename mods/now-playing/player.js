// The Linux side: every media player that speaks MPRIS, through playerctl.
// Spotify wins when it runs; else the player that plays; else the first one.

import { exec } from "herdr";

const FIELDS = ["status", "playerName", "mpris:trackid", "title", "artist", "album", "mpris:artUrl", "mpris:length", "position", "volume", "xesam:url"];
const FORMAT = FIELDS.map((field) => `{{${field}}}`).join("\u001f");

function parseLine(line) {
  const [status, player, trackid, title, artist, album, art, length, position, volume, url] = line.split("\u001f");
  return {
    status, player, trackid, title, artist, album, art, url,
    length: Number(length) / 1e6 || 0,
    position: Number(position) / 1e6 || 0,
    volume: Math.round((Number(volume) || 0) * 100),
  };
}

export function choosePlayer(players, last) {
  return players.find((p) => p.player === "spotify")
    ?? players.find((p) => p.status === "Playing")
    ?? players.find((p) => p.player === last)
    ?? players[0]
    ?? null;
}

export async function readPlayers() {
  const result = await exec("playerctl", ["--all-players", "metadata", "--format", FORMAT], { timeout: 5000 });
  if (result.code !== 0) return [];
  return result.stdout.split("\n").filter(Boolean).map(parseLine);
}

export async function command(player, ...args) {
  const result = await exec("playerctl", ["--player", player, ...args], { timeout: 5000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `playerctl ${args[0]} failed`);
}

// A Spotify track's open.spotify.com link, for saving it; null for other players.
export function spotifyTrackUrl(state) {
  const fromUrl = /^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})/.exec(state?.url ?? "");
  const fromId = /\/track\/([A-Za-z0-9]{22})$/.exec(state?.trackid ?? "");
  const id = fromUrl?.[1] ?? fromId?.[1];
  return id ? `https://open.spotify.com/track/${id}` : null;
}

// Short, stable file names for cover art.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// Copies a local (file://) cover or downloads an https:// one into the app home, where image() can read it.
// Resolves with the path relative to the app home, or null.
const FETCH_ART = `
src=$1; out=$2; tmp=$out.part
mkdir -p "$(dirname "$out")" || exit 1
for f in "$out".png "$out".jpg "$out".webp; do [ -s "$f" ] && { echo "$f"; exit 0; }; done
case $src in
  /*) cp -- "$src" "$tmp" ;;
  https://*) curl -sfL -m 20 -o "$tmp" -- "$src" ;;
  *) exit 1 ;;
esac || { rm -f "$tmp"; exit 1; }
case $(file -b --mime-type "$tmp") in
  image/png) ext=png ;; image/jpeg) ext=jpg ;; image/webp) ext=webp ;;
  *) rm -f "$tmp"; exit 1 ;;
esac
mv "$tmp" "$out.$ext" && echo "$out.$ext"
`;

export async function fetchArt(appHome, art, trackid) {
  if (!art) return null;
  // Browsers reuse one temp file for every track, so the track is part of the name.
  const name = `data/now-playing/art/${hash(art + "|" + trackid)}`;
  const source = art.startsWith("file://") ? decodeURIComponent(art.slice(7)) : art;
  const result = await exec("sh", ["-c", FETCH_ART, "fetch-art", source, `${appHome}/${name}`], { timeout: 25000 });
  if (result.code !== 0) return null;
  const path = result.stdout.trim();
  return path.startsWith(appHome + "/") ? path.slice(appHome.length + 1) : null;
}

export async function pruneArt(appHome) {
  await exec("find", [`${appHome}/data/now-playing/art`, "-type", "f", "-mtime", "+7", "-delete"]).catch(() => null);
}
