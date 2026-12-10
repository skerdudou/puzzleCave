import { PREVIEW } from './preview';

/**
 * Whether the arcade mode is offered (DEVELOPMENT.md › Arcade in the release): always on the
 * development server and in the preview of `main`; in the release only once the repository
 * variable ARCADE_IN_RELEASE is 1 (the workflow then builds it with VITE_ARCADE=1).
 */
export const ARCADE_ON: boolean =
  import.meta.env.DEV || PREVIEW || import.meta.env.VITE_ARCADE === '1';
