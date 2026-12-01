import { config } from "./config.js";

/**
 * The addresses the server answers on: the website's (PQ_BASE_URL) first,
 * then the one the apps and Twilio's webhooks use (PQ_INFRASTRUCTURE_URL),
 * when they are set. Read from the configuration on each call, so a change
 * to it takes effect at once.
 * @returns the configured addresses, each as a URL
 */
export function siteAddresses(): URL[] {
  return [config.PQ_BASE_URL, config.PQ_INFRASTRUCTURE_URL]
    .filter((address) => address !== undefined)
    .map((address) => new URL(address));
}

/**
 * Gets the infrastructure address, when one is set and differs from the
 * website's: the address whose visitors are sent on to the website.
 * @returns the infrastructure address, or undefined
 */
export function infrastructureAddress(): URL | undefined {
  if (!config.PQ_INFRASTRUCTURE_URL || !config.PQ_BASE_URL) {
    return undefined;
  }
  const infrastructure = new URL(config.PQ_INFRASTRUCTURE_URL);
  return infrastructure.origin === new URL(config.PQ_BASE_URL).origin
    ? undefined
    : infrastructure;
}
