import type { components } from '@/api/schema';

/** The networks Circlo imports from (v1.4: Instagram; Facebook and Snapchat later). */
export type ImportedFrom = components['schemas']['ImportSource'];

/** "Instagram", for the line beside an imported post's date and the import screens. */
export const IMPORTED_FROM: Record<ImportedFrom, string> = { instagram: 'Instagram', facebook: 'Facebook', snapchat: 'Snapchat' };
