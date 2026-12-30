// Shared with the browser, so this file must not import server code

/** Monthly fee packages. A house with no subscription rows pays the full one. */
export const FEE_PACKAGES: Record<number, string[]> = {
  120000: ['Pokok', 'Air', 'Sampah'],
  70000: ['Pokok', 'Air'],
  50000: ['Pokok'],
};

export const FULL_FEE = 120000;
