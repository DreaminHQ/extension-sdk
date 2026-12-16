/* Shared KV helpers for Host city guide (organizer editor + attendee guide). */
(function () {
  "use strict";

  const CATEGORIES = ["Coffee", "Food", "Transit", "Accessibility", "Other"];
  const SAMPLE_PLACES = [
    {
      name: "Example Coffee Roasters",
      category: "Coffee",
      area: "Near the venue",
      tip: "Quiet upstairs seating before 9am. Example data for local preview.",
      url: "",
    },
    {
      name: "Example Station Shuttle",
      category: "Transit",
      area: "Main entrance",
      tip: "Step-free route to the venue. Example data for local preview.",
      url: "",
    },
  ];

  function settings(dhq) {
    const raw = dhq.context.settings || {};
    const title = typeof raw.guideTitle === "string" && raw.guideTitle.trim() ? raw.guideTitle.trim() : "Host city guide";
    const intro =
      typeof raw.intro === "string" && raw.intro.trim()
        ? raw.intro.trim()
        : "Local places recommended by the organizing team.";
    const exampleTitle = !(typeof raw.guideTitle === "string" && raw.guideTitle.trim());
    const exampleIntro = !(typeof raw.intro === "string" && raw.intro.trim());
    return { title, intro, exampleTitle, exampleIntro };
  }

  function normalize(value) {
    if (!value || typeof value !== "object") return null;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!name) return null;
    const category = CATEGORIES.includes(value.category) ? value.category : "Other";
    const url = typeof value.url === "string" && /^https:\/\//i.test(value.url.trim()) ? value.url.trim() : "";
    return {
      name,
      category,
      area: typeof value.area === "string" ? value.area.trim() : "",
      tip: typeof value.tip === "string" ? value.tip.trim() : "",
      url,
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    };
  }

  function sortPlaces(places) {
    return places.slice().sort((a, b) => {
      const catA = CATEGORIES.indexOf(a.category);
      const catB = CATEGORIES.indexOf(b.category);
      if (catA !== catB) return catA - catB;
      return a.name.localeCompare(b.name);
    });
  }

  async function loadPlaces(dhq) {
    const entries = await dhq.kv.list("place:");
    const places = [];
    for (const entry of entries) {
      const place = normalize(entry.value);
      if (!place) continue;
      places.push({ id: String(entry.key).slice("place:".length), ...place });
    }
    return sortPlaces(places);
  }

  async function savePlace(dhq, id, place) {
    const payload = {
      name: place.name,
      category: place.category,
      area: place.area,
      tip: place.tip,
      url: place.url,
      updatedAt: new Date().toISOString(),
    };
    await dhq.kv.set("place:" + id, payload);
    return { id, ...payload };
  }

  function newId() {
    const random = Math.random().toString(36).slice(2, 7);
    return "p" + Date.now().toString(36) + random;
  }

  window.CityGuide = { CATEGORIES, SAMPLE_PLACES, settings, normalize, sortPlaces, loadPlaces, savePlace, newId };
})();
