/* Shared KV + sponsor helpers for Sponsor lead capture (crew capture + organizer dashboard). */
(function () {
  "use strict";

  const SAMPLE_SPONSORS = [
    { id: "sample-sponsor-1", name: "Example Cloud", tier: "gold", booth: "B-12", websiteUrl: null, leadCaptureEnabled: true },
    { id: "sample-sponsor-2", name: "Example Labs", tier: "silver", booth: "A-04", websiteUrl: null, leadCaptureEnabled: true },
  ];
  const SAMPLE_LEADS = [
    {
      id: "sample-lead-1",
      sponsorId: "sample-sponsor-1",
      sponsorName: "Example Cloud",
      sponsorBooth: "B-12",
      name: "Jordan Example",
      email: "jordan@example.com",
      company: "Example Community",
      note: "Interested in a community org discount.",
      createdAt: "2026-01-01T10:00:00.000Z",
    },
  ];
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function settings(dhq) {
    const raw = dhq.context.settings || {};
    const intro =
      typeof raw.intro === "string" && raw.intro.trim()
        ? raw.intro.trim()
        : "Record visitors who agreed to be contacted by this sponsor.";
    const exampleIntro = !(typeof raw.intro === "string" && raw.intro.trim());
    return { intro, exampleIntro };
  }

  function normalizeSponsor(value) {
    if (!value || typeof value !== "object") return null;
    const id = typeof value.id === "string" ? value.id : "";
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!id || !name) return null;
    return {
      id,
      name,
      tier: typeof value.tier === "string" ? value.tier : "community",
      booth: typeof value.booth === "string" ? value.booth.trim() : "",
      websiteUrl: typeof value.websiteUrl === "string" && /^https:\/\//i.test(value.websiteUrl) ? value.websiteUrl : null,
      leadCaptureEnabled: value.leadCaptureEnabled !== false,
    };
  }

  async function loadSponsors(dhq) {
    if (dhq.isMock) return SAMPLE_SPONSORS.slice();
    try {
      const list = await dhq.api.getSponsors();
      if (!Array.isArray(list)) return [];
      return list.map(normalizeSponsor).filter(Boolean);
    } catch {
      return [];
    }
  }

  function normalizeLead(value) {
    if (!value || typeof value !== "object") return null;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    const email = typeof value.email === "string" ? value.email.trim().toLowerCase() : "";
    const sponsorId = typeof value.sponsorId === "string" ? value.sponsorId : "";
    const sponsorName = typeof value.sponsorName === "string" ? value.sponsorName.trim() : "";
    if (!name || !EMAIL_RE.test(email) || !sponsorId || !sponsorName) return null;
    return {
      sponsorId,
      sponsorName,
      sponsorBooth: typeof value.sponsorBooth === "string" ? value.sponsorBooth.trim() : "",
      name,
      email,
      company: typeof value.company === "string" ? value.company.trim().slice(0, 120) : "",
      note: typeof value.note === "string" ? value.note.trim().slice(0, 400) : "",
      createdAt: typeof value.createdAt === "string" ? value.createdAt : null,
    };
  }

  function sortLeads(leads) {
    return leads.slice().sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  }

  async function loadLeads(dhq) {
    const entries = await dhq.kv.list("lead:");
    const leads = [];
    for (const entry of entries) {
      const lead = normalizeLead(entry.value);
      if (!lead) continue;
      leads.push({ id: String(entry.key).slice("lead:".length), ...lead });
    }
    return sortLeads(leads);
  }

  async function saveLead(dhq, id, lead) {
    const payload = {
      sponsorId: lead.sponsorId,
      sponsorName: lead.sponsorName,
      sponsorBooth: lead.sponsorBooth || "",
      name: lead.name,
      email: lead.email,
      company: lead.company || "",
      note: lead.note || "",
      createdAt: new Date().toISOString(),
    };
    await dhq.kv.set("lead:" + id, payload);
    return { id, ...payload };
  }

  async function removeLead(dhq, id) {
    await dhq.kv.delete("lead:" + id);
  }

  function newId() {
    const random = Math.random().toString(36).slice(2, 7);
    return "l" + Date.now().toString(36) + random;
  }

  function csvCell(value) {
    const text = String(value == null ? "" : value);
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function leadsToCsv(leads) {
    const header = ["Sponsor", "Booth", "Name", "Email", "Company", "Note", "Captured at"];
    const rows = leads.map((lead) => [
      lead.sponsorName,
      lead.sponsorBooth,
      lead.name,
      lead.email,
      lead.company,
      lead.note,
      lead.createdAt,
    ]);
    return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  function formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  window.SponsorLeads = {
    SAMPLE_SPONSORS,
    SAMPLE_LEADS,
    EMAIL_RE,
    settings,
    loadSponsors,
    normalizeLead,
    sortLeads,
    loadLeads,
    saveLead,
    removeLead,
    newId,
    leadsToCsv,
    formatTime,
  };
})();
