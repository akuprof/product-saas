// Trichy Insight AI Engine: quality-control gateway
//
// Stage 4 of the pipeline. Runs pre-publication assertions on a job's
// rendered media — vertical safe-area dimensions, audio/video sync delta,
// slide-count consistency, and valid (non-empty) file sizes — before the
// job is allowed to reach the publishing engine. Failures short-circuit
// the job to `qc_failed` instead of publishing broken assets.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  getAudioDurationInSeconds,
  getVideoMetadata,
} from "npm:@remotion/media-utils@4.0.501";
import { captureException } from "../_shared/sentry.ts";

const MAX_SYNC_DELTA_SECONDS = 0.2;
const MIN_FILE_SIZE_BYTES = 5_000;
const EXPECTED_WIDTH = 1080;
const EXPECTED_HEIGHT = 1920;

interface QcGatewayRequest {
  job_id: string;
}

interface Slide {
  slide_number: number;
  tamil_text: string;
  image_prompt: string;
}

interface StoryPayload {
  slides: Slide[];
}

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

async function checkFileSize(url: string, label: string): Promise<Check> {
  try {
    const response = await fetch(url, { method: "HEAD" });
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    const passed = response.ok && contentLength >= MIN_FILE_SIZE_BYTES;
    return {
      name: `file_size:${label}`,
      passed,
      detail: passed
        ? `${contentLength} bytes`
        : `status=${response.status} content-length=${contentLength}`,
    };
  } catch (err) {
    return {
      name: `file_size:${label}`,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { job_id }: QcGatewayRequest = await req.json();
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
    .select("id, carousel_urls, audio_url, video_url, subtitle_srt")
    .eq("job_id", job_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (jobError || mediaError || !job?.story_payload || !mediaAsset?.video_url) {
    return new Response(
      JSON.stringify({
        error: jobError?.message ?? mediaError?.message ??
          "Missing job or rendered media",
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  const story = job.story_payload as StoryPayload;
  const checks: Check[] = [];

  checks.push({
    name: "slide_count",
    passed: mediaAsset.carousel_urls?.length === story.slides.length,
    detail: `slides=${story.slides.length} carousel_urls=${
      mediaAsset.carousel_urls?.length ?? 0
    }`,
  });

  checks.push(
    await checkFileSize(mediaAsset.video_url, "video"),
    await checkFileSize(mediaAsset.audio_url, "audio"),
    ...(await Promise.all(
      mediaAsset.carousel_urls.map((url: string, i: number) =>
        checkFileSize(url, `slide_${i + 1}`)
      ),
    )),
  );

  try {
    const [videoMeta, audioDuration] = await Promise.all([
      getVideoMetadata(mediaAsset.video_url),
      getAudioDurationInSeconds(mediaAsset.audio_url),
    ]);

    checks.push({
      name: "safe_area_dimensions",
      passed: videoMeta.width === EXPECTED_WIDTH &&
        videoMeta.height === EXPECTED_HEIGHT,
      detail: `${videoMeta.width}x${videoMeta.height}`,
    });

    const syncDelta = Math.abs(videoMeta.durationInSeconds - audioDuration);
    checks.push({
      name: "sync_duration_delta",
      passed: syncDelta < MAX_SYNC_DELTA_SECONDS,
      detail: `delta=${syncDelta.toFixed(3)}s (video=${
        videoMeta.durationInSeconds.toFixed(3)
      }s audio=${audioDuration.toFixed(3)}s)`,
    });
  } catch (err) {
    await captureException(err, { function: "qc-gateway", job_id });
    checks.push({
      name: "media_metadata_probe",
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  const passed = checks.every((check) => check.passed);
  const qcReport = { passed, checks, checked_at: new Date().toISOString() };

  await supabase
    .from("content_jobs")
    .update({
      qc_report: qcReport,
      status: passed ? "processing" : "qc_failed",
    })
    .eq("id", job_id);

  if (passed) {
    // Hand off to the publishing engine (stage 5) without blocking the response.
    const handoff = fetch(`${supabaseUrl}/functions/v1/publishing-engine`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ job_id }),
    }).catch((err) => console.error("publishing-engine handoff failed:", err));

    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(handoff);
  }

  return new Response(JSON.stringify({ qc_report: qcReport }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
