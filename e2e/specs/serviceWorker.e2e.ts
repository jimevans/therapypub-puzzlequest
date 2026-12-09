// The service worker, which answers repeat visits from its copy of the app.
import { blockedByPolicy, recordPolicyViolations } from "../support.js";

describe("the service worker", () => {
  before(async () => {
    await recordPolicyViolations();
  });

  it("opens a page from its copy on a repeat visit", async () => {
    await browser.url("/login");
    await expect($("#login")).toBeDisplayed();
    // The worker registers once the page has loaded, then installs and
    // activates in the background, which a new browser profile can take many
    // seconds over. So the test asks, again and again, whether it's active
    // yet, rather than waiting inside one script, which a browser stops after
    // 30 seconds.
    await browser.waitUntil(
      () =>
        browser.execute(async () =>
          Boolean((await navigator.serviceWorker.getRegistration())?.active)
        ),
      {
        timeout: 120000,
        interval: 500,
        timeoutMsg: "the service worker didn't become active",
      }
    );

    await browser.url("/user/password/forgot");
    await expect($("h1")).toBeDisplayed();
    // The worker controls the page, and holds its copy of the app's page to
    // answer with. (Chrome also reports starting the worker for the page, in
    // workerStart; Firefox reports 0 there.)
    expect(
      await browser.execute(() => navigator.serviceWorker.controller !== null)
    ).toBe(true);
    expect(
      await browser.execute(async () => Boolean(await caches.match("/")))
    ).toBe(true);
    expect(await blockedByPolicy()).toEqual([]);
  });

  it("leaves the administrators' screens to the server", async () => {
    await browser.url("/quests");

    // Signed out, the server sends the visitor to sign in, which the app's own
    // page couldn't do before loading.
    await expect(browser).toHaveUrl(expect.stringContaining("/login?next="));
    expect(await blockedByPolicy()).toEqual([]);
  });
});
