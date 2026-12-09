export type SectionIconId =
  | 'folder'
  | 'code'
  | 'briefcase'
  | 'graduation-cap'
  | 'shield'
  | 'book'
  | 'activity'
  | 'heart-pulse'
  | 'wallet'
  | 'flag'
  | 'star'
  | 'home'
  | 'user'
  | 'plane'
  | 'terminal'
  | 'zap'

export const sectionIconPresets: { id: SectionIconId; label: string }[] = [
  { id: 'folder', label: 'Folder' },
  { id: 'code', label: 'Code' },
  { id: 'briefcase', label: 'Work' },
  { id: 'graduation-cap', label: 'Study' },
  { id: 'shield', label: 'Security' },
  { id: 'book', label: 'Reading' },
  { id: 'activity', label: 'Fitness' },
  { id: 'heart-pulse', label: 'Health' },
  { id: 'wallet', label: 'Finance' },
  { id: 'flag', label: 'Goals' },
  { id: 'star', label: 'Star' },
  { id: 'home', label: 'Home' },
]

const knownSectionIcons = new Set<string>([
  ...sectionIconPresets.map((p) => p.id),
  'user',
  'plane',
  'terminal',
  'zap',
])

export function hasSectionIcon(icon?: string | null): boolean {
  return Boolean(icon && knownSectionIcons.has(icon))
}
