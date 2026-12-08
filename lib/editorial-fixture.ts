// Editorial Bridge room data (P015-EDITORIAL-ROOM). A SYNTHETIC fixture copied from the genovus-editorial-bridge
// vertical slice (run_20261208T143600Z, commit 035ef6e): ffmpeg test-signal media, a made-up cut, made-up faults and
// made-up review decisions. No client media. Local absolute paths and file:// URIs were removed at copy time; media is
// named by filename only. Pure module (no fs, no server imports) so the client room can import it directly.
import raw from './editorial-fixture.json';

export type FrameRange = { in: number; out: number; duration: number; convention: string; tc_in: string; tc_out_exclusive: string; tc_last_frame_inclusive: string };
export type Decision = 'keep' | 'must-fix' | 'editor-fix' | 'Genovus-fix';

export type EdClip = {
  event: number; name: string; media_id: string | null; reel: string; offline: boolean;
  src_in: number; src_tc_in: string; dur: number; rec_in: number; rec_out: number; rec_tc_in: string; rec_tc_out: string;
  speed: number; effects: string[]; markers: string[];
};
export type EdMarker = { name: string; in: number; out: number; color?: string | null; tc_in: string };
export type EdTransition = { name: string; at: number; in: number; out: number };

export type AudioTrack = { track: number; codec: string; channels: number; channel_layout?: string; sample_rate: number; bit_depth: number; title?: string };
export type VideoInfo = { codec: string; profile?: string; width: number; height: number; pix_fmt?: string; bit_depth: number; colour?: Record<string, string>; frames?: number };
export type Timebase = { num: number; den: number; drop_frame: boolean; fps?: number; nominal_tc_fps?: number; start_tc: string; start_frame?: number };

export type EdMedia = {
  media_id: string; reel: string; filename: string; size_bytes: number; sha256: string; container: string;
  video: VideoInfo; timebase: Timebase; audio_tracks: AudioTrack[]; policy: string; slate: { scene: string; take: string; source: string };
  proxy: { filename: string; sha256: string; width: number; height: number; codec: string; audio_tracks: number };
};

export type BinEntry = {
  media_id: string; filename: string; reel: string;
  visual_category: { suggestion: string; confidence: number; needs_review: boolean; method: string; features?: Record<string, number> };
};

export type EdIssue = {
  id: string; kind: string; origin: string; note: string; event: number; clip: string; media_id: string | null; reel: string;
  speed: number; handles: number; decision: Decision; suggested_decision: Decision; decided_by: string; marker: string;
  record: FrameRange; source: FrameRange; source_consumed: FrameRange;
};

export type FormatReport = {
  adapter: string; file: string; status: string; documented_untested_limits: string[];
  diff: { equal_on_survivable: boolean; survived: string[]; lost: string[]; changed: Record<string, unknown>[] };
};

export type SliceRequest = {
  request_id: string; issue_id: string; decision: Decision; speed: number; reason: string; reel: string; clip_name: string; status: string;
  media_id: string | null; original_filename: string; original_sha256: string | null; original_size_bytes?: number;
  timebase?: Timebase; source_frames: Omit<FrameRange, 'tc_last_frame_inclusive'> & { tc_last_frame_inclusive?: string };
  source_frames_with_handles?: FrameRange;
  handles: { requested_handles: number; head_handle?: number; tail_handle?: number; head_shortfall?: number; tail_shortfall?: number; note?: string };
  media_relative_frames?: { in: number; out: number; convention: string };
  video?: VideoInfo; audio_tracks?: AudioTrack[]; delivery?: { transcode: string; audio: string; verify: string };
};

export type EditorialFixture = {
  schema: string; synthetic: true;
  source: { repo: string; commit: string; run: string; artifacts_sha256: Record<string, string> };
  version_pin: { cut: string; cut_version: string; otio_sha256: string };
  timeline: {
    name: string; label: string; rate: string; nominal_tc_fps: number; record_start_frame: number; record_start_tc: string;
    total_frames: number; end_tc: string; clips: EdClip[]; transitions: EdTransition[]; markers: EdMarker[];
  };
  intake: { label: string; generated_at: string; media: EdMedia[]; proxy_map: { immutable: boolean; rule: string; pairs: { media_id: string; original_sha256: string; proxy_sha256: string }[] } };
  bins: { schema: string; bin_source: string; category_method: string; needs_review_below: number; scenes: Record<string, Record<string, BinEntry[]>>; unbinned: unknown[] };
  continuity: { range_convention: string; decision_values: Decision[]; detectors: Record<string, string>; issues: EdIssue[] };
  roundtrip: {
    source_summary: { record_start_frame: number; video_tracks: number; audio_tracks: number; clip_count: number; timeline_markers: string[]; clip_markers: string[] };
    formats: Record<string, FormatReport>;
    adapters: { available: string[]; opentimelineio: string; [k: string]: unknown };
    injected_faults: { kind: string; event: number; detect?: boolean; note: string }[];
  };
  slices: { label: string; generated_at: string; requested_for_decisions: Decision[]; requests: SliceRequest[]; requests_sha256: string };
};

// JSON module inference does not narrow literals (synthetic: true, Decision unions), so assert the shape once here.
export const EDITORIAL_FIXTURE = raw as unknown as EditorialFixture;
