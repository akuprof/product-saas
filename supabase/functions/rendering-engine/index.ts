// Trichy Insight AI Engine: rendering engine
//
// Stage 3 of the pipeline. Takes a job's slides (content engine) and
// generated media (media engine) and renders the final vertical MP4 via
// the Remotion composition deployed to AWS Lambda (see remotion/). The
// resulting video URL is written back onto the job's `media_assets` row.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  getRenderProgress,
  renderMediaOnLambda,
} from "npm:@remotion/lambda@4.0.501/client";
import { captureException } from "../_shared/sentry.ts";

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 100; // ~5 minutes

interface RenderingEngineRequest {
  job_id: string;
}

interface Slide {
  slide_number: number;
  tamil_text: string;
  image_prompt: string;
}

interface StoryPayload {
  slides: Slide[];
  narration_script: string;
  hashtags: string[];
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { job_id }: RenderingEngineRequest = await req.json();
  if (!job_id) {
    return new Response(JSON.stringify({ error: "Missing job_id" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  const { data: job, error: jobError } = await supabase
    .from("content_jobs")
    .select("id, story_payload")
    .eq("id", job_id)
    .single();

  const { data: mediaAsset, error: mediaError } = await supabase
    .from("media_assets")
    .select("id, carousel_urls, audio_url, subtitle_srt")
    .eq("job_id", job_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (jobError || mediaError || !job?.story_payload || !mediaAsset) {
    return new Response(
      JSON.stringify({
        error: jobError?.message ?? mediaError?.message ??
          "Missing job or media assets",
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  const story = job.story_payload as StoryPayload;

  try {
    const slides = story.slides.map((slide, index) => ({
      slide_number: slide.slide_number,
      tamil_text: slide.tamil_text,
      image_url: mediaAsset.carousel_urls[index],
    }));

    const { renderId, bucketName } = await renderMediaOnLambda({
      region:
        (Deno.env.get("REMOTION_AWS_REGION") ?? "us-east-1") as "us-east-1",
      functionName: Deno.env.get("REMOTION_LAMBDA_FUNCTION_NAME")!,
      serveUrl: Deno.env.get("REMOTION_SERVE_URL")!,
      composition: "TrichyInsightReel",
      inputProps: {
        slides,
        audioUrl: mediaAsset.audio_url,
        subtitleSrt: mediaAsset.subtitle_srt,
      },
      codec: "h264",
    });

    let outputUrl: string | undefined;
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      const progress = await getRenderProgress({
        renderId,
        bucketName,
        functionName: Deno.env.get("REMOTION_LAMBDA_FUNCTION_NAME")!,
        region:
          (Deno.env.get("REMOTION_AWS_REGION") ?? "us-east-1") as "us-east-1",
      });

      if (progress.fatalErrorEncountered) {
        throw new Error(
          `Remotion render failed: ${
            progress.errors.map((e) => e.message).join("; ")
          }`,
        );
      }
      if (progress.done) {
        outputUrl = progress.outputFile ?? undefined;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }

    if (!outputUrl) {
      throw new Error("Render timed out waiting for Remotion Lambda");
    }

    const { data: updatedAsset, error: updateError } = await supabase
      .from("media_assets")
      .update({ video_url: outputUrl })
      .eq("id", mediaAsset.id)
      .select()
      .single();
    if (updateError) throw updateError;

    // Hand off to the QC gateway (stage 4) without blocking the response.
    const handoff = fetch(`${supabaseUrl}/functions/v1/qc-gateway`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ job_id }),
    }).catch((err) => console.error("qc-gateway handoff failed:", err));

    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(handoff);

    return new Response(JSON.stringify({ media_asset: updatedAsset }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await captureException(err, { function: "rendering-engine", job_id });
    await supabase.from("content_jobs").update({ status: "failed" }).eq(
      "id",
      job_id,
    );

    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
