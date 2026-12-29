// The palettes themselves are in src/themes.css. Ids must match the attribute values there
// and the list in UpdateProfileRequestValidator (AuthValidators.cs).
export const COLOR_THEMES = [
  { id: 'default', label: 'Default', description: 'The original blue', group: 'color' },
  { id: 'amber', label: 'Amber', description: 'Warm yellow', group: 'color' },
  { id: 'ocean', label: 'Ocean', description: 'Sky blue on blue-gray', group: 'color' },
  { id: 'forest', label: 'Forest', description: 'Calm green', group: 'color' },
  { id: 'violet', label: 'Violet', description: 'Soft purple', group: 'color' },
  { id: 'graphite', label: 'Graphite', description: 'Black, white and gray', group: 'color' },
  { id: 'sepia', label: 'Sepia', description: 'Cream background, less glare', group: 'accessible' },
  { id: 'contrast', label: 'High contrast', description: 'Stronger text and borders', group: 'accessible' },
  { id: 'red-green', label: 'Red-green color blind', description: 'Protanopia and deuteranopia', group: 'accessible' },
  { id: 'blue-yellow', label: 'Blue-yellow color blind', description: 'Tritanopia', group: 'accessible' },
] as const;

export type ColorThemeId = (typeof COLOR_THEMES)[number]['id'];

export function toColorTheme(value: string | null | undefined): ColorThemeId {
  return COLOR_THEMES.find((t) => t.id === value)?.id ?? 'default';
}
