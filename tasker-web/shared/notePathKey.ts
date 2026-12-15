// Locale-independent Unicode NFC normalization + case folding must match in browsers and Workers.
export function notePathKey(path: string): string {
  return path.trim().normalize('NFC').toLowerCase();
}
