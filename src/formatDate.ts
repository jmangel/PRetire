/** A date from a date input, like "July 1, 2044". */
export const formatPlannedDate = (date: Date) =>
  date.toLocaleDateString('en-US', {
    timeZone: 'UTC', // date inputs are parsed as UTC midnight
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
