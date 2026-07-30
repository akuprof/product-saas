// Trichy Insight AI Engine: article submission intake
//
// Entry point for the pipeline. No CMS integration required — content is
// submitted directly (e.g. from web/index.html: paste the article text,
// optionally attach reference images). Enqueues a `content_jobs` row and
// hands off to the content engine (stage 1).

import { createClient } from "npm:@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-submit-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface ArticleSubmission {
  headline: string;
  body: string;
  source_media_urls?: string[];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  const submitToken = Deno.env.get("SUBMIT_TOKEN");
  if (submitToken && req.headers.get("x-submit-token") !== submitToken) {
    return new Response(JSON.stringify({ error: "Invalid submit token" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const { headline, body, source_media_urls }: ArticleSubmission = await req
    .json();

  if (!headline || !body) {
    return new Response(JSON.stringify({ error: "Missing headline or body" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  const { data, error } = await supabase
    .from("content_jobs")
    .insert({
      article_id: crypto.randomUUID(),
      headline,
      status: "pending",
      source_media_urls: source_media_urls ?? [],
    })
    .select()
    .single();

  if (error) {
    await captureException(error, { function: "submit-article" });
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Hand off to the content engine (stage 1) without blocking the response.
  const handoff = fetch(`${supabaseUrl}/functions/v1/content-engine`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${supabaseKey}`,
    },
    body: JSON.stringify({ job_id: data.id, article_text: body }),
  }).catch((err) => console.error("content-engine handoff failed:", err));

  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil(handoff);

  return new Response(JSON.stringify({ job: data }), {
    status: 201,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
});
