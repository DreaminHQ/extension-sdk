/* Shared KV helpers for Room readiness (organizer + overview card). */
(function () {
  "use strict";

  const DEFAULT_ROOMS = ["Main hall", "Breakout room A", "Breakout room B"];
  const DEFAULT_CHECKS = [
    "Microphone and audio",
    "Projector or display",
    "Captions or recording link",
    "Signage and room name",
    "Water for speakers",
  ];

  function parseList(value, fallback) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) return fallback.slice();
    const items = text
      .split(/\r?\n|,/)
      .map((item) => item.trim())
      .filter(Boolean);
    return items.length > 0 ? [...new Set(items)] : fallback.slice();
  }

  function roomId(name) {
    const id = String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    return id || "room";
  }

  function config(dhq) {
    const settings = dhq.context.settings || {};
    const roomsText = typeof settings.rooms === "string" ? settings.rooms.trim() : "";
    const checksText = typeof settings.checklist === "string" ? settings.checklist.trim() : "";
    return {
      title: typeof settings.title === "string" && settings.title.trim() ? settings.title.trim() : "Room readiness",
      rooms: parseList(settings.rooms, DEFAULT_ROOMS),
      checks: parseList(settings.checklist, DEFAULT_CHECKS),
      exampleRooms: !roomsText,
      defaultChecks: !checksText,
    };
  }

  function keyFor(name) {
    return "room:" + roomId(name);
  }

  async function loadRoom(dhq, name, checks) {
    let raw = null;
    try {
      raw = await dhq.kv.get(keyFor(name));
    } catch (error) {
      // A missing KV entry is a normal first run, not an error.
      const message = error && error.message ? String(error.message) : "";
      if (!/no value|not found|404/i.test(message)) throw error;
    }
    const data = raw && typeof raw === "object" ? raw : {};
    const checked = new Set(
      Array.isArray(data.checked)
        ? data.checked.filter((item) => typeof item === "string" && checks.includes(item))
        : [],
    );
    return {
      id: roomId(name),
      name,
      exists: Boolean(raw),
      checked,
      notes: typeof data.notes === "string" ? data.notes : "",
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
    };
  }

  async function loadAll(dhq, cfg) {
    const rooms = [];
    for (const name of cfg.rooms) rooms.push(await loadRoom(dhq, name, cfg.checks));
    return rooms;
  }

  async function saveRoom(dhq, room, checks) {
    const payload = {
      name: room.name,
      checked: checks.filter((item) => room.checked.has(item)),
      notes: room.notes,
      updatedAt: new Date().toISOString(),
    };
    await dhq.kv.set(keyFor(room.name), payload);
    room.exists = true;
    room.updatedAt = payload.updatedAt;
    return room;
  }

  function stats(room, checks) {
    const done = checks.filter((item) => room.checked.has(item)).length;
    return { done, total: checks.length, ready: done === checks.length, remaining: checks.length - done };
  }

  function nextCheck(room, checks) {
    return checks.find((item) => !room.checked.has(item)) || "";
  }

  function formatStamp(iso) {
    if (!iso) return "Not saved yet";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "Saved";
    return "Saved " + date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function statusChip(room, checks) {
    const info = stats(room, checks);
    const chip = document.createElement("span");
    chip.className = "chip " + (info.ready ? "chip-ok" : info.done > 0 ? "chip-warn" : "chip-muted");
    chip.textContent = info.ready ? "Ready" : info.done + " of " + info.total;
    return chip;
  }

  window.RoomReadiness = { config, loadAll, saveRoom, stats, nextCheck, formatStamp, statusChip, keyFor };
})();
