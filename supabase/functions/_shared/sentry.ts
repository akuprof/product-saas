// Minimal Sentry error reporting shared across edge functions. Avoids the
// full @sentry/deno SDK — just enough to post an exception event to
// Sentry's HTTP ingest API using the DSN's public key.

function parseDsn(dsn: string) {
  const url = new URL(dsn);
  const projectId = url.pathname.replace("/", "");
  return {
    publicKey: url.username,
    ingestUrl: `${url.protocol}//${url.host}/api/${projectId}/store/`,
  };
}

export async function captureException(
  err: unknown,
  context: { function: string; job_id?: string },
) {
  const dsn = Deno.env.get("SENTRY_DSN");
  if (!dsn) {
    console.error(`[${context.function}]`, err);
    return;
  }

  try {
    const { publicKey, ingestUrl } = parseDsn(dsn);
    const message = err instanceof Error ? err.message : String(err);
    const stacktrace = err instanceof Error ? err.stack : undefined;

    await fetch(ingestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${publicKey}`,
      },
      body: JSON.stringify({
        message,
        level: "error",
        tags: { function: context.function, job_id: context.job_id ?? "" },
        extra: { stacktrace },
        platform: "javascript",
        timestamp: Date.now() / 1000,
      }),
    });
  } catch (reportingError) {
    console.error("Sentry reporting failed:", reportingError);
    console.error(`[${context.function}]`, err);
  }
}
