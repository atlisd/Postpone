import { networkInterfaces } from 'node:os';

/**
 * Makes sure exactly one API is answering before the suite runs.
 *
 * The Docker API and a local `dotnet run` can both listen on port 5001: Docker binds every
 * interface, dotnet only loopback, and loopback wins. They sign tokens with different secrets, so
 * when the local one comes up mid-run, logins made against Docker suddenly get empty 401s and
 * specs fail with unrelated-looking errors such as "Unexpected end of JSON input".
 */
const API_URL = process.env.E2E_API_URL ?? 'http://localhost:5001';
const READY_TIMEOUT_MS = 30_000;

const TWO_APIS = `Two different APIs are answering on ${API_URL} (usually Docker and a local \`dotnet run\`). `
  + 'Stop one of them, e.g. `docker compose stop api`, and run the tests again.';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Status code, or null if nothing answers. */
async function status(url: string, headers?: Record<string, string>): Promise<number | null> {
  try {
    return (await fetch(url, { headers, signal: AbortSignal.timeout(2_000) })).status;
  } catch {
    return null;
  }
}

async function waitUntilReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while ((await status(`${API_URL}/health`)) !== 200) {
    if (Date.now() > deadline) {
      throw new Error(`No healthy API at ${API_URL}. Start it with \`docker compose up api -d\` or \`dotnet run\`.`);
    }
    await sleep(500);
  }
}

async function login(): Promise<string> {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`Test account login failed at ${API_URL} (${res.status}). Check client/e2e/.env and that the account exists.`);
  }
  return (await res.json()).accessToken;
}

/** The same port on this machine's network addresses, which reaches Docker even when loopback doesn't. */
function externalUrls(): string[] {
  const { protocol, port } = new URL(API_URL);
  return Object.values(networkInterfaces())
    .flatMap(addresses => addresses ?? [])
    .filter(a => a.family === 'IPv4' && !a.internal)
    .map(a => `${protocol}//${a.address}:${port}`);
}

/** Throws if any API on the port rejects a token that another one just issued. */
async function assertSingleApi(token: string): Promise<void> {
  const headers = { Authorization: `Bearer ${token}` };
  const [local, ...external] = await Promise.all(
    [API_URL, ...externalUrls()].map(url => status(`${url}/api/auth/me`, headers)),
  );
  if (local === 401 || external.includes(401)) throw new Error(TWO_APIS);
}

export default async function globalSetup() {
  await waitUntilReady();
  await assertSingleApi(await login());

  // Check again afterwards, with a fresh token, in case a second API came up during the run.
  return async () => {
    await assertSingleApi(await login());
  };
}
