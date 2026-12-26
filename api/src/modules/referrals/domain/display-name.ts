/**
 * What a participant may know about someone they referred: first name and the initial of the last
 * name. Anything with digits or an "@" (an e-mail or a tax id typed as a name) is left out.
 */
export function referredDisplayName(name: string | null): string | null {
  const parts = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter((part) => part && !/[\d@]/.test(part));
  if (parts.length === 0) return null;
  const [first] = parts;
  if (parts.length === 1) return first;
  const initial = [...parts[parts.length - 1]][0].toLocaleUpperCase('pt-BR');
  return `${first} ${initial}.`;
}
