// Retrieves get recent past date fr from the current context.
export function getRecentPastDateFR(): string {
  const today = new Date();
  const daysToSubtract = Math.floor(Math.random() * 2) + 2;
  today.setDate(today.getDate() - daysToSubtract);

  return today.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

