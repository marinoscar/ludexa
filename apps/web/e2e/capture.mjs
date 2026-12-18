// A page screenshot that survives CI's virtual display refusing one capture
// ("Unable to capture screenshot"): it is tried up to three times, half a
// second apart. A third refusal fails as page.screenshot does, so a baseline
// comparison never runs on a missing image.
export async function capture(page, options) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await page.screenshot(options);
    } catch (error) {
      if (attempt >= 3 || !/Unable to capture screenshot/.test(String(error?.message ?? error))) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
