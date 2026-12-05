/**
 * Work / personal profiles. A profile is a lens over the same local data:
 * events carry an optional `profile`; otherwise it is derived from their
 * category through the profile's category list.
 */

export const DEFAULT_PROFILES = [
  { id: 'work', label: 'Travail', color: '#6e8efb', categories: ['dev', 'cours', 'devoir', 'examen'] },
  { id: 'personal', label: 'Personnel', color: '#3ecf8e', categories: ['perso', 'sport'] },
];

export const ALL_PROFILES = 'all';

export function normalizeProfiles(profiles) {
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_PROFILES;
  const seen = new Set();
  return list
    .filter(profile => profile && typeof profile.id === 'string' && profile.id && !seen.has(profile.id) && seen.add(profile.id))
    .map(profile => ({
      id: profile.id,
      label: String(profile.label || profile.id),
      color: profile.color || '#8b8b8b',
      categories: Array.isArray(profile.categories) ? profile.categories.filter(Boolean) : [],
    }));
}

export function resolveEventProfile(event, profiles = DEFAULT_PROFILES) {
  if (event?.profile && profiles.some(profile => profile.id === event.profile)) return event.profile;
  const match = profiles.find(profile => profile.categories.includes(event?.category));
  return match?.id || null;
}

export function matchesProfile(item, activeProfile, profiles = DEFAULT_PROFILES) {
  if (!activeProfile || activeProfile === ALL_PROFILES) return true;
  const resolved = resolveEventProfile(item, profiles);
  // Items without any profile stay visible everywhere: hiding them would look like data loss.
  return resolved === null || resolved === activeProfile;
}

export function filterByProfile(items = [], activeProfile, profiles = DEFAULT_PROFILES) {
  if (!activeProfile || activeProfile === ALL_PROFILES) return items;
  return items.filter(item => matchesProfile(item, activeProfile, profiles));
}
