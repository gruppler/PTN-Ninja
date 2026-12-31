// @ts-check
/**
 * Registering makes an account and ties the name to it.
 */
const { test, expect } = require("@playwright/test");
const { AUTH, PROJECT, createAccount, openApp } = require("./helpers");

const TIMEOUT = 15000;

const unique = () => Date.now().toString(36);

const getUser = (page) =>
  page.evaluate(() => window.app.$store.state.online.user);

test("signing up with email makes an account", async ({ page }) => {
  const taken = `Taken${unique()}`;
  await createAccount(taken);
  await openApp(page);
  await page.evaluate(() => {
    window.app.$router.push("/login/register");
  });
  const dialog = page.locator(".q-dialog");
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const submit = dialog.getByRole("button", { name: "Register", exact: true });

  // Names can be checked while signed out
  await field("Player Name").fill(taken);
  await expect(dialog).toContainText("That name is already taken", {
    timeout: TIMEOUT,
  });

  const name = `Reg${unique()}`;
  const email = `${name.toLowerCase()}@example.com`;
  await field("Player Name").fill(` ${name} `);
  await field("Email Address").fill(email);
  await field("Password").fill("password123");
  await expect(submit).toBeEnabled({ timeout: TIMEOUT });
  await submit.click();

  await page.waitForURL((url) => url.pathname === "/account", {
    timeout: 30000,
  });
  await expect(field("Player Name")).toHaveValue(name);
  const user = await getUser(page);
  expect(user).toMatchObject({
    email,
    emailVerified: false,
    displayName: name,
    hasPassword: true,
    discordId: null,
  });

  // The name is claimed for this account
  const owner = await page.evaluate(
    async (name) =>
      (
        await window.db.collection("names").doc(name.toLowerCase()).get()
      ).data(),
    name
  );
  expect(owner).toEqual({ uid: user.uid });
});

test("a changed email address can be recovered signed out, by its link", async ({
  page,
}) => {
  const { email, password, uid } = await createAccount(`Rec${unique()}`);
  await openApp(page);
  await page.evaluate(
    async ({ email, password }) => {
      const { dispatch } = window.app.$store;
      await dispatch("online/LOG_IN", { email, password });
      await dispatch("online/UPDATE_ACCOUNT", { email: `new-${email}` });
      await dispatch("online/LOG_OUT");
    },
    { email, password }
  );
  // What was sent to the old address
  const response = await fetch(
    `${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`
  );
  const { oobCodes } = await response.json();
  const { oobCode } = oobCodes.find(
    (code) => code.requestType === "RECOVER_EMAIL" && code.email === email
  );

  await page.goto(`/auth?mode=recoverEmail&oobCode=${oobCode}`);
  await expect(page.getByLabel("Email Address")).toHaveValue(email, {
    timeout: 30000,
  });
  await openApp(page);
  expect(await getUser(page)).toBe(null);
  await page.evaluate(
    (account) => window.app.$store.dispatch("online/LOG_IN", account),
    { email, password }
  );
  expect(await getUser(page)).toMatchObject({ uid, email });
});

// The boot watchdog reloads a page that has no q-layout 10s after loading
test("the page an account email links to isn't reloaded", async ({ page }) => {
  await page.goto("/auth?mode=verifyEmail&oobCode=unknown");
  await page.evaluate(() => (window.stayed = true));
  await page.waitForTimeout(12000);
  expect(await page.evaluate(() => window.stayed)).toBe(true);
});
