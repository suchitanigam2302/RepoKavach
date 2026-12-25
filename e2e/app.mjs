/** Confirms the address of a new account through the test inbox, if the server asks for it. */
export async function confirmEmail(page, email, inbox = process.env.MAILPIT ?? 'http://localhost:8025') {
  const { origin } = new URL(page.url());
  const asked = await page.getByText('Confirm your email address.').waitFor({ timeout: 4000 }).then(() => true, () => false);
  if (!asked) return;
  for (let i = 0; i < 50; i++) {
    const { messages } = await (await fetch(`${inbox}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json();
    for (const { ID } of messages) {
      const token = (await (await fetch(`${inbox}/api/v1/message/${ID}`)).json()).Text.match(/\/verify-email(#\S+)/)?.[1];
      if (!token) continue;
      await page.goto(`${origin}/verify-email${token}`);
      await page.getByRole('button', { name: 'Continue' }).or(page.getByRole('link', { name: 'Continue' })).click();
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No confirmation email for ${email}`);
}

/** Opens a page from the sidebar, or by its address if it belongs to another panel. */
export async function openPage(page, path) {
  const link = page.locator(`aside a[href="${path}"]`);
  await page.locator('aside').waitFor();
  if (await link.count()) await link.click();
  else await page.goto(new URL(path, page.url()).href);
  await page.locator('main h1').waitFor();
}
