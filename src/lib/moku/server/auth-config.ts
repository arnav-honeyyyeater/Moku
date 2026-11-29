import "server-only";

export function signupsEnabled() {
  return process.env.SIGNUPS_ENABLED === "true";
}
