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
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const payload: ArticleWebhookPayload = await req.json();
  const { id: article_id, headline } = payload.record;

  if (!article_id || !headline) {
    return new Response(
      JSON.stringify({ error: "Missing article id or headline" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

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

  return new Response(JSON.stringify({ job: data }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
});
