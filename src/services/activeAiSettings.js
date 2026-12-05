// Full app settings, kept up to date by App.jsx, for AI callers (the note
// editor) that do not receive them. A separate module so App does not pull
// the AI client into the startup chunk.
let activeSettings = {};

export function setActiveAiSettings(settings) {
  activeSettings = settings || {};
}

export function getActiveAiSettings() {
  return activeSettings;
}
