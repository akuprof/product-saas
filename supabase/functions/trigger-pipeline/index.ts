// Trichy Insight AI Engine: pipeline trigger
//
// Invoked by a database webhook on article insertion in the source CMS.
// Enqueues a `content_jobs` row so downstream workers (content, media,
// rendering, QC, publishing) can pick it up.

import { createClient } from "npm:@supabase/supabase-js@2";

interface ArticleWebhookPayload {
  record: {
    id: string;
    headline: string;
    body: string;
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const payload: ArticleWebhookPayload = await req.json();
  const { id: article_id, headline, body } = payload.record;

  if (!article_id || !headline || !body) {
    return new Response(
      JSON.stringify({ error: "Missing article id, headline, or body" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  const { data, error } = await supabase
    .from("content_jobs")
    .insert({ article_id, headline, status: "pending" })
    .select()
    .single();

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Hand off to the content engine (stage 1) without blocking the webhook response.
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
    headers: { "Content-Type": "application/json" },
  });
});
