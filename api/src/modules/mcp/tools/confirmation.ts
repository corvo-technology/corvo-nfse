/**
 * Two-step confirmation for the tools that do something big or that cannot be undone.
 * The first call only describes what would happen and hands out a single-use token;
 * the second one repeats the same arguments with `confirm: true` and that token.
 * The check itself lives in `confirmation-gate.ts`, not in each tool.
 */
export const CONFIRM_PROPERTY = {
  type: 'boolean',
  description:
    'Must be true to really do it, together with confirmation_token. Without it nothing happens: only a preview comes back, to show to the user.',
} as const;

export const CONFIRMATION_TOKEN_PROPERTY = {
  type: 'string',
  description:
    'The confirmation_token returned by the preview. Single use, valid for 10 minutes, and only for exactly the same arguments and the same preview: if what would be done changed, a new preview comes back.',
} as const;

export const CONFIRMATION_PROPERTIES = {
  confirm: CONFIRM_PROPERTY,
  confirmation_token: CONFIRMATION_TOKEN_PROPERTY,
} as const;

const SECOND_CALL =
  'Show the preview to the user and only after they agree call again with the same arguments plus confirm: true and the confirmation_token of the preview.';

export const CONFIRM_NOTE = ` Without a confirmed preview nothing is done: the first call returns a preview and a confirmation_token. ${SECOND_CALL}`;

/** For the tools that only ask for a confirmation in the live environment. */
export const LIVE_CONFIRM_NOTE = ` In a live (production) connection nothing is done on the first call: it returns a preview and a confirmation_token. ${SECOND_CALL} A test connection runs directly.`;

export const PREVIEW_MESSAGE =
  'Nothing was done. Show this to the user and, if they agree, call again with the same arguments plus confirm: true and this confirmation_token.';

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
