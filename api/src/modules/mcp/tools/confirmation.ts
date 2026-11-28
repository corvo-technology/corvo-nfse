/**
 * Two-step confirmation for the tools that do something big or that cannot be undone.
 * Without `confirm: true` the tool changes nothing and only describes what it would do.
 */
export const CONFIRM_PROPERTY = {
  type: 'boolean',
  description:
    'Must be true to really do it. Without it nothing happens: only a preview comes back, to show to the user.',
} as const;

export const CONFIRM_NOTE =
  ' Without confirm: true nothing is done: it returns a preview. Show the preview to the user and only call again with confirm: true after they agree.';

export const PREVIEW_MESSAGE =
  'Nothing was done. Show this to the user and call again with confirm: true.';

export type PreviewResult<T extends object> = {
  status: 'preview';
  done: false;
  message: string;
  preview: T;
};

export function previewResult<T extends object>(
  preview: T,
  message: string = PREVIEW_MESSAGE,
): PreviewResult<T> {
  return { status: 'preview', done: false, message, preview };
}
