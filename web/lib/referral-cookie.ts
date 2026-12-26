/** First-party cookie that remembers the referral link until the account is created. */
export const REFERRAL_COOKIE = "corvo_ref";
/** Same format the API issues: nothing else is ever stored. */
export const REFERRAL_CODE_PATTERN = /^[23456789abcdefghjkmnpqrstuvwxyz_]{12}$/;
/** Where the browser lands after a referral link: a fixed path, never taken from the request. */
export const REFERRAL_LANDING_PATH = "/";
