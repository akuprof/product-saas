// Trichy Insight AI Engine: publishing engine
//
// Stage 5 (final) of the pipeline. Takes a QC-passed job and dispatches
// its rendered assets to every configured channel — Instagram Reel,
// Instagram Carousel, Facebook, YouTube Shorts, Telegram — recording one
// `publishing_logs` row per platform. The job is marked `completed` once
// dispatch has been attempted on every channel (per-platform failures are
// logged, not fatal to the job as a whole), or `failed` if every channel
// failed.

import { createClient } from "npm:@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";

interface PublishingEngineRequest {
  job_id: string;
}

interface StoryPayload {
  hashtags: string[];
}

// deno-lint-ignore no-explicit-any
type SupabaseClient = ReturnType<typeof createClient<any>>;

interface PlatformResult {
  platform: string;
  external_post_id: string | null;
  status: "success" | "failed";
  error_message: string | null;
}

function buildCaption(headline: string, hashtags: string[]): string {
  return `${headline}\n\n${
    hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" ")
  }`;
}

async function publishInstagramReel(
  videoUrl: string,
  caption: string,
): Promise<PlatformResult> {
  const igUserId = Deno.env.get("IG_BUSINESS_ACCOUNT_ID")!;
  const token = Deno.env.get("META_ACCESS_TOKEN")!;
  const base = `https://graph.facebook.com/v19.0/${igUserId}`;

  const create = await fetch(
    `${base}/media?media_type=REELS&video_url=${
      encodeURIComponent(videoUrl)
    }&caption=${encodeURIComponent(caption)}&access_token=${token}`,
    { method: "POST" },
  );
  const created = await create.json();
  if (!create.ok) {
    throw new Error(
      created.error?.message ?? "IG reel container creation failed",
    );
  }

  const creationId = created.id;
  for (let attempt = 0; attempt < 30; attempt++) {
    const status = await fetch(
      `https://graph.facebook.com/v19.0/${creationId}?fields=status_code&access_token=${token}`,
    );
    const statusJson = await status.json();
    if (statusJson.status_code === "FINISHED") break;
    if (statusJson.status_code === "ERROR") {
      throw new Error("IG reel processing failed");
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  const publish = await fetch(
    `${base}/media_publish?creation_id=${creationId}&access_token=${token}`,
    { method: "POST" },
  );
  const published = await publish.json();
  if (!publish.ok) {
    throw new Error(published.error?.message ?? "IG reel publish failed");
  }

  return {
    platform: "instagram_reel",
    external_post_id: published.id,
    status: "success",
    error_message: null,
  };
}

async function publishInstagramCarousel(
  imageUrls: string[],
  caption: string,
): Promise<PlatformResult> {
  const igUserId = Deno.env.get("IG_BUSINESS_ACCOUNT_ID")!;
  const token = Deno.env.get("META_ACCESS_TOKEN")!;
  const base = `https://graph.facebook.com/v19.0/${igUserId}`;

  const childIds: string[] = [];
  for (const imageUrl of imageUrls) {
    const child = await fetch(
      `${base}/media?image_url=${
        encodeURIComponent(imageUrl)
      }&is_carousel_item=true&access_token=${token}`,
      { method: "POST" },
    );
    const childJson = await child.json();
    if (!child.ok) {
      throw new Error(
        childJson.error?.message ?? "IG carousel child creation failed",
      );
    }
    childIds.push(childJson.id);
  }

  const carousel = await fetch(
    `${base}/media?media_type=CAROUSEL&children=${childIds.join(",")}&caption=${
      encodeURIComponent(caption)
    }&access_token=${token}`,
    { method: "POST" },
  );
  const carouselJson = await carousel.json();
  if (!carousel.ok) {
    throw new Error(
      carouselJson.error?.message ?? "IG carousel creation failed",
    );
  }

  const publish = await fetch(
    `${base}/media_publish?creation_id=${carouselJson.id}&access_token=${token}`,
    { method: "POST" },
  );
  const published = await publish.json();
  if (!publish.ok) {
    throw new Error(published.error?.message ?? "IG carousel publish failed");
  }

  return {
    platform: "instagram_carousel",
    external_post_id: published.id,
    status: "success",
    error_message: null,
  };
}

async function publishFacebookVideo(
  videoUrl: string,
  caption: string,
): Promise<PlatformResult> {
  const pageId = Deno.env.get("FACEBOOK_PAGE_ID")!;
  const token = Deno.env.get("META_ACCESS_TOKEN")!;

  const response = await fetch(
    `https://graph-video.facebook.com/v19.0/${pageId}/videos`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        file_url: videoUrl,
        description: caption,
        access_token: token,
      }),
    },
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error?.message ?? "Facebook video publish failed");
  }

  return {
    platform: "facebook_video",
    external_post_id: result.id,
    status: "success",
    error_message: null,
  };
}

async function getYoutubeAccessToken(): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("YOUTUBE_CLIENT_ID")!,
      client_secret: Deno.env.get("YOUTUBE_CLIENT_SECRET")!,
      refresh_token: Deno.env.get("YOUTUBE_REFRESH_TOKEN")!,
      grant_type: "refresh_token",
    }),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error_description ?? "YouTube token refresh failed");
  }
  return result.access_token;
}

async function publishYoutubeShorts(
  videoUrl: string,
  headline: string,
  caption: string,
): Promise<PlatformResult> {
  const accessToken = await getYoutubeAccessToken();
  const videoBytes = await (await fetch(videoUrl)).arrayBuffer();

  const metadata = {
    snippet: { title: headline, description: caption, categoryId: "25" },
    status: { privacyStatus: "public" },
  };

  const boundary = "trichy-insight-boundary";
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${
      JSON.stringify(metadata)
    }\r\n`,
    `--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`,
    videoBytes,
    `\r\n--${boundary}--`,
  ]);

  const response = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error?.message ?? "YouTube upload failed");
  }

  return {
    platform: "youtube_shorts",
    external_post_id: result.id,
    status: "success",
    error_message: null,
  };
}

async function publishTelegram(
  videoUrl: string,
  caption: string,
): Promise<PlatformResult> {
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID")!;

  const response = await fetch(
    `https://api.telegram.org/bot${botToken}/sendVideo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, video: videoUrl, caption }),
    },
  );
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(result.description ?? "Telegram send failed");
  }

  return {
    platform: "telegram",
    external_post_id: String(result.result.message_id),
    status: "success",
    error_message: null,
  };
}

async function notifyCms(articleId: string, results: PlatformResult[]) {
  const webhookUrl = Deno.env.get("CMS_UPDATE_WEBHOOK_URL");
  if (!webhookUrl) return;

  await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      article_id: articleId,
      publishing_results: results,
    }),
  }).catch((err) => console.error("CMS notify failed:", err));
}

async function attempt(
  supabase: SupabaseClient,
  job_id: string,
  fn: () => Promise<PlatformResult>,
  platform: string,
): Promise<PlatformResult> {
  try {
    const result = await fn();
    await supabase.from("publishing_logs").insert({
      ...result,
      job_id,
      published_at: new Date().toISOString(),
    });
    return result;
  } catch (err) {
    await captureException(err, {
      function: `publishing-engine:${platform}`,
      job_id,
    });
    const result: PlatformResult = {
      platform,
      external_post_id: null,
      status: "failed",
      error_message: err instanceof Error ? err.message : String(err),
    };
    await supabase.from("publishing_logs").insert({ ...result, job_id });
    return result;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { job_id }: PublishingEngineRequest = await req.json();
  if (!job_id) {
    return new Response(JSON.stringify({ error: "Missing job_id" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: job, error: jobError } = await supabase
    .from("content_jobs")
    .select("id, article_id, headline, story_payload, qc_report")
    .eq("id", job_id)
    .single();

  const { data: mediaAsset, error: mediaError } = await supabase
    .from("media_assets")
    .select("carousel_urls, video_url")
    .eq("job_id", job_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (jobError || mediaError || !job || !mediaAsset?.video_url) {
    return new Response(
      JSON.stringify({
        error: jobError?.message ?? mediaError?.message ??
          "Missing job or media assets",
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  if (!(job.qc_report as { passed?: boolean } | null)?.passed) {
    return new Response(JSON.stringify({ error: "Job has not passed QC" }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });
  }

  const story = job.story_payload as StoryPayload;
  const caption = buildCaption(job.headline as string, story.hashtags ?? []);
  const videoUrl = mediaAsset.video_url as string;
  const carouselUrls = mediaAsset.carousel_urls as string[];

  const results = await Promise.all([
    attempt(
      supabase,
      job_id,
      () => publishInstagramReel(videoUrl, caption),
      "instagram_reel",
    ),
    attempt(
      supabase,
      job_id,
      () => publishInstagramCarousel(carouselUrls, caption),
      "instagram_carousel",
    ),
    attempt(
      supabase,
      job_id,
      () => publishFacebookVideo(videoUrl, caption),
      "facebook_video",
    ),
    attempt(
      supabase,
      job_id,
      () => publishYoutubeShorts(videoUrl, job.headline as string, caption),
      "youtube_shorts",
    ),
    attempt(
      supabase,
      job_id,
      () => publishTelegram(videoUrl, caption),
      "telegram",
    ),
  ]);

  await notifyCms(job.article_id as string, results);

  const anySucceeded = results.some((result) => result.status === "success");
  await supabase
    .from("content_jobs")
    .update({ status: anySucceeded ? "completed" : "failed" })
    .eq("id", job_id);

  return new Response(JSON.stringify({ results }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
