/* Shared KV helpers for Venue map (organizer editor + attendee/crew guide). */
(function () {
  "use strict";

  const CATEGORIES = ["Entrance", "Room", "Sponsor", "Food", "Restroom", "Other"];
  const CATEGORY_CLASS = {
    Entrance: "cat-entrance",
    Room: "cat-room",
    Sponsor: "cat-sponsor",
    Food: "cat-food",
    Restroom: "cat-restroom",
    Other: "cat-other",
  };
  const SAMPLE_PINS = [
    { name: "Main entrance", category: "Entrance", floor: "Ground", x: 10, y: 86, note: "Step-free ramp on the east side." },
    { name: "Main hall", category: "Room", floor: "Ground", x: 46, y: 34, note: "Keynotes and general sessions." },
    { name: "Expo booths", category: "Sponsor", floor: "Ground", x: 78, y: 68, note: "Sponsor tables line the west wall." },
    { name: "Coffee and lunch", category: "Food", floor: "Ground", x: 28, y: 62, note: "Allergen labels on every tray." },
    { name: "Restrooms", category: "Restroom", floor: "Ground", x: 88, y: 22, note: "Accessible stall and baby change." },
  ];

  function settings(dhq) {
    const raw = dhq.context.settings || {};
    const title = typeof raw.venueTitle === "string" && raw.venueTitle.trim() ? raw.venueTitle.trim() : "Venue map";
    const intro =
      typeof raw.intro === "string" && raw.intro.trim()
        ? raw.intro.trim()
        : "Find rooms, entrances and sponsor booths on the floor plan.";
    const exampleTitle = !(typeof raw.venueTitle === "string" && raw.venueTitle.trim());
    const exampleIntro = !(typeof raw.intro === "string" && raw.intro.trim());
    return { title, intro, exampleTitle, exampleIntro };
  }

  function clampPercent(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 50;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  function normalize(value) {
    if (!value || typeof value !== "object") return null;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!name) return null;
    const category = CATEGORIES.includes(value.category) ? value.category : "Other";
    return {
      name,
      category,
      floor: typeof value.floor === "string" ? value.floor.trim().slice(0, 60) : "",
      x: clampPercent(value.x),
      y: clampPercent(value.y),
      note: typeof value.note === "string" ? value.note.trim() : "",
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    };
  }

  function sortPins(pins) {
    return pins.slice().sort((a, b) => {
      const catA = CATEGORIES.indexOf(a.category);
      const catB = CATEGORIES.indexOf(b.category);
      if (catA !== catB) return catA - catB;
      return a.name.localeCompare(b.name);
    });
  }

  async function loadPins(dhq) {
    const entries = await dhq.kv.list("pin:");
    const pins = [];
    for (const entry of entries) {
      const pin = normalize(entry.value);
      if (!pin) continue;
      pins.push({ id: String(entry.key).slice("pin:".length), ...pin });
    }
    return sortPins(pins);
  }

  async function savePin(dhq, id, pin) {
    const payload = {
      name: pin.name,
      category: pin.category,
      floor: pin.floor,
      x: pin.x,
      y: pin.y,
      note: pin.note,
      updatedAt: new Date().toISOString(),
    };
    await dhq.kv.set("pin:" + id, payload);
    return { id, ...payload };
  }

  async function removePin(dhq, id) {
    await dhq.kv.delete("pin:" + id);
  }

  function newId() {
    const random = Math.random().toString(36).slice(2, 7);
    return "m" + Date.now().toString(36) + random;
  }

  window.VenueMap = {
    CATEGORIES,
    CATEGORY_CLASS,
    SAMPLE_PINS,
    settings,
    normalize,
    sortPins,
    loadPins,
    savePin,
    removePin,
    newId,
  };
})();
