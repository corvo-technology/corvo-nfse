/**
 * "O que já aconteceu" on the public status page, written by hand: add the newest entry at the top.
 * `date` is YYYY-MM-DD. Say only what is known to have happened: no guessed cause, and nothing
 * about customers or infrastructure (this repository and the page are public).
 */
export interface StatusHistoryEntry {
  date: string;
  pt: { title: string; duration: string; text: string };
  en: { title: string; duration: string; text: string };
}

export const STATUS_HISTORY: StatusHistoryEntry[] = [
  {
    date: "2026-12-22",
    pt: { title: "API fora do ar", duration: "Cerca de 5h35", text: "A API ficou fora do ar e voltou no mesmo dia." },
    en: { title: "API down", duration: "About 5h35", text: "The API was down and came back the same day." },
  },
];
