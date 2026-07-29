export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

function timestampToSeconds(timestamp: string): number {
  const [hms, millis] = timestamp.trim().split(",");
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + s + Number(millis) / 1000;
}

export function parseSrt(srt: string): SubtitleCue[] {
  return srt
    .trim()
    .split(/\r?\n\r?\n/)
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const lines = block.trim().split(/\r?\n/);
      const index = Number(lines[0]);
      const [start, end] = lines[1].split("-->").map((t) => t.trim());
      const text = lines.slice(2).join(" ");
      return {
        index,
        startSeconds: timestampToSeconds(start),
        endSeconds: timestampToSeconds(end),
        text,
      };
    });
}

export function activeCue(cues: SubtitleCue[], seconds: number): SubtitleCue | undefined {
  return cues.find((cue) => seconds >= cue.startSeconds && seconds <= cue.endSeconds);
}
