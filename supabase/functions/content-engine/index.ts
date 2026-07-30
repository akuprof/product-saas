// Trichy Insight AI Engine: content engine
//
// Stage 1 of the pipeline. Takes a pending `content_jobs` row, sends the
// raw Tamil article to the LLM, and stores the structured storyboard
// (8-10 slides + spoken narration script + image prompts) back onto the
// job as `story_payload`. Downstream stages (media, rendering, QC,
// publishing) read this payload to do their work.

import { createClient } from "npm:@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";

const STORY_SCHEMA = {
  name: "trichy_insight_storyboard",
  schema: {
    type: "object",
    properties: {
      slides: {
        type: "array",
        minItems: 8,
        maxItems: 10,
        items: {
          type: "object",
          properties: {
            slide_number: { type: "integer" },
            tamil_text: { type: "string" },
            image_prompt: { type: "string" },
          },
          required: ["slide_number", "tamil_text", "image_prompt"],
          additionalProperties: false,
        },
      },
      narration_script: {
        type: "string",
        description: "Full spoken-Tamil voiceover script covering all slides",
      },
      hashtags: {
        type: "array",
        items: { type: "string" },
      },
    },
    required: ["slides", "narration_script", "hashtags"],
    additionalProperties: false,
  },
  strict: true,
} as const;

interface ContentEngineRequest {
  job_id: string;
  article_text: string;
}

async function generateStoryboard(articleText: string) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${Deno.env.get("OPENAI_API_KEY")}`,
    },
    body: JSON.stringify({
      model: "gpt-4o",
      messages: [
        {
          role: "system",
          content:
            "You are a senior Tamil news editor. Convert the given Tamil news " +
            "article into an 8-10 slide social media carousel storyboard plus " +
            "a spoken-Tamil narration script for a vertical video reel. Each " +
            "slide needs concise Tamil display text and a descriptive image " +
            "generation prompt (in English) for its background art.",
        },
        { role: "user", content: articleText },
      ],
      response_format: { type: "json_schema", json_schema: STORY_SCHEMA },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `OpenAI request failed: ${response.status} ${await response.text()}`,
    );
  }

  const completion = await response.json();
  return JSON.parse(completion.choices[0].message.content);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { job_id, article_text }: ContentEngineRequest = await req.json();

  if (!job_id || !article_text) {
    return new Response(
      JSON.stringify({ error: "Missing job_id or article_text" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  await supabase
    .from("content_jobs")
    .update({ status: "processing" })
    .eq("id", job_id);

  try {
    const storyPayload = await generateStoryboard(article_text);

    const { data, error } = await supabase
      .from("content_jobs")
      .update({ story_payload: storyPayload })
      .eq("id", job_id)
      .select()
      .single();

    if (error) throw error;

    // Hand off to the media engine (stage 2) without blocking the response.
    const handoff = fetch(`${supabaseUrl}/functions/v1/media-engine`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ job_id }),
    }).catch((err) => console.error("media-engine handoff failed:", err));

    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(handoff);

    return new Response(JSON.stringify({ job: data }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await captureException(err, { function: "content-engine", job_id });
    await supabase
      .from("content_jobs")
      .update({ status: "failed" })
      .eq("id", job_id);

    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
