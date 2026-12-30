// Shared with the browser, so this file must not import server code
export const PING_INTERVAL_MS = 60_000;
// Longer than two pings, so one slow or missed ping does not flip a user offline
export const ONLINE_WINDOW_MS = 150_000;
