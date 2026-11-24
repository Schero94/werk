/** The provider suggested to someone who hasn't chosen one yet, in onboarding and on the Models page. */
export const RECOMMENDED_PROVIDER = 'anthropic';

/** Whether a card steps back: when the recommended provider is in the same list and this card is neither it nor the one chosen. */
export function quietOthers(
  list: readonly {id: string}[],
  id: string,
  selected?: string,
): boolean {
  return (
    id !== RECOMMENDED_PROVIDER &&
    id !== selected &&
    list.some(p => p.id === RECOMMENDED_PROVIDER)
  );
}
