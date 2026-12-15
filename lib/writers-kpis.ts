// Writer's Room KPIs v0.1 (STAFF ONLY: internal costs). Generated from writers-room-pilot/console_v2/ROOM_KPIS_v0.1.json (2026-12-14). Server-only: it is
// read by /api/console/writers for staff and never shipped to the browser bundle or public/. Replace with the worker's
// per-job COSTS.json in private Blob once every pod is tagged with its job id.
import 'server-only';
import type { RoomKpis } from './writers-kpis-core';

export const ROOM_KPIS: RoomKpis = {
 "backfill_through": "2026-12-15T15:10:00Z",
 "as_of": "2026-12-15 10:10 ET (IEW re-runs 12-14 23:31 to 12-15 10:08 ET hand-mapped from the pod logs: the per-job costs doc was overwritten by each attempt)",
 "source": "writers-room-pilot/console_v2/ROOM_KPIS_v0.1.json",
 "runway_credit_usd": 0.01,
 "method": [
  "GPU $ from messy-king/ops/gpu_ledger.csv usd column, mapped to rooms by pod id via genovus-motion-bridge/ACTIVITY.md (UTC in ledger, ET in ACTIVITY); untagged rows mapped by pod id",
  "Shared own-engine pods split IEW/LTL by render GPU-seconds from genovus-tech-ip/developments/19-voice-engine/RUN_2026-12-13_cas_v0.1.md (labelled allocated)",
  "Runway $ = recorded credits x $0.01; unrecorded gens are listed and only priced in the separate estimate column",
  "Finished minutes = minutes of a room the operator accepted or that is in staff review on the hosted engine; Lee to Lucille counts 0 (not client-grade)"
 ],
 "rooms": [
  {
   "roomId": "9kwoxi0nj0emv0g6",
   "title": "Pass the Matzo",
   "budget_credits": 450,
   "budget_note": "pre-run estimate (old per-character model); recalibrated 2026-12-13 to per-line billing",
   "writer": "Rain Pryor",
   "state": "Released to 1 reviewer",
   "recorded_usd": 11.84,
   "with_estimate_usd": 11.84,
   "gpu_usd": 0.17,
   "runway_credits": 1167,
   "runway_not_recorded": [
    "22 correction re-voices (12-11 23:31)",
    "v0.3 re-voice 184 clips"
   ],
   "llm_usd": null,
   "rows": 1032,
   "minutes": 82.3,
   "finished_minutes": 82.3,
   "per_finished_min": 0.144,
   "per_finished_min_est": 0.144,
   "hours": {
    "upload_to_first_read": 3.3,
    "upload_to_room_live": 19.4,
    "note": "received 12-11 15:51 ET; read assembled 19:08 ET; room live staff-only 12-12 11:16 ET; reviewer granted 12-13 19:07 ET"
   },
   "refused": {
    "hosted_refused": 6,
    "open_engine_rows": 6,
    "note": "voiced on Qwen3 in v0.1 before the held-line rule"
   },
   "retakes": {
    "correction_revoices": 22,
    "simultaneous_split": 7,
    "typo_fixes": 6
   },
   "reviewer": "v0.2 RELEASE (calibration only), 0 re-render",
   "human_review_time": "not recorded",
   "challenges": [
    "Hosted spend 1,167 credits vs 450 estimated (2.6x)",
    "6 lines refused by hosted moderation; voiced on Qwen3 before the held-line rule existed",
    "Slash/simultaneous lines spoken whole (caught by the operator): 22 clips re-voiced",
    "v0.3 Voice DNA re-voice hit Runway's 500/day task limit at row ~236; last resume 12-13 21:36 ET ended rc=143 (SIGTERM, cause not logged); 184 clips done, 638 remaining"
   ],
   "improve": [
    "Price every line, retries included, before spend",
    "Held-and-flagged path for refused lines instead of an open engine",
    "Finish v0.3 on the engine the operator picks"
   ],
   "actions": [
    {
     "what": "Per-line estimator (2a7b79c)",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "Parser splits simultaneous lines + corrections ledger",
     "status": "done",
     "when": "2026-12-11"
    },
    {
     "what": "Runway Tier 3: 2,000 gens / rolling 24 h",
     "status": "done",
     "when": "2026-12-14"
    },
    {
     "what": "Resume v0.3 Voice DNA re-voice (638 rows)",
     "status": "planned",
     "when": "after the engine decision"
    },
    {
     "what": "Ask the writer about lines 865 and 920",
     "status": "planned",
     "when": "not sent"
    }
   ]
  },
  {
   "roomId": "lxccsik12x5zckmiteyi",
   "title": "The Bag Lady",
   "budget_credits": 490,
   "budget_note": "pre-run estimate; 32 voice designs (1,000+ credits) and the fix rounds were not in it",
   "writer": "Cas Sigers",
   "state": "Released",
   "recorded_usd": 35.43,
   "with_estimate_usd": 35.43,
   "gpu_usd": 1.63,
   "runway_credits": 3349,
   "runway_not_recorded": [],
   "llm_usd": 0.31,
   "rows": 1692,
   "minutes": 135.2,
   "finished_minutes": 135.2,
   "per_finished_min": 0.262,
   "per_finished_min_est": 0.262,
   "hours": {
    "upload_to_first_room": 8.5,
    "upload_to_fixed_room": 14.8,
    "note": "portal upload by 12-12 20:29 ET; first room 12-13 04:56 ET (about 4 h of it blocked by GPU stock and a 429); fix run ended about 11:16 ET; release time not recorded (live by 12-13 20:52 ET)"
   },
   "refused": {
    "hosted_refused": 0,
    "open_engine_rows": 0
   },
   "retakes": {
    "revoiced_rows": 3,
    "recasts": 1
   },
   "reviewer": "fix_needed (4 reasons, 10 re-render suggestions) at release",
   "human_review_time": "not recorded",
   "challenges": [
    "No GPU stock in the volume's data center (every class refused 12-12 21:43 ET)",
    "Pod parse dropped a cue (962 vs 963): curly quotes broken by the C locale",
    "Voice designs (1,000 credits) were not in the 490-credit estimate; Runway allowed only about 20 designs per 24 h (undocumented 429)",
    "Released with reviewer verdict fix_needed (10 re-render suggestions)",
    "Voice DNA v0.2 (930 lines) staged but never run: waits on the Runway cap"
   ],
   "improve": [
    "Count voice designs in every quote",
    "Reuse paid voices from the library",
    "No release while re-render suggestions are open, unless the operator waives them"
   ],
   "actions": [
    {
     "what": "Region-portable jobs (retained work in private Blob)",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "gsm_parse UTF-8 + quote fold",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "Worker reuses paid designs, at most 4 in flight (29a1f76)",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "Voice library: 67 READY voices",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "Living rooms accept revisions (1beab66)",
     "status": "done",
     "when": "2026-12-13"
    },
    {
     "what": "Voice DNA v0.2 re-voice (930 lines)",
     "status": "planned",
     "when": "after the engine decision"
    }
   ]
  },
  {
   "roomId": "rknuhkf4zl6nk2jeh7sg",
   "title": "I'm Every Woman",
   "writer": "Cas Sigers",
   "state": "Released 12-14 20:48 ET (v0.3 live, v0.4 staged)",
   "recorded_usd": 18.89,
   "with_estimate_usd": 29.89,
   "gpu_usd": 7.4,
   "runway_credits": 1112,
   "runway_not_recorded": [
    "character pass about 1,009 rows (pods 1eshj7y8g47t6o / yr5r9gwzm5m19n)",
    "narrator audition 42 gens",
    "Kaiya test 8 gens"
   ],
   "rerun_note": "after 12-14 20:59 ET: takes run4 35 cr + pod $0.52, Kaia persist pod $0.54, 3 aborted pods $0.04, takes v0.4 19 cr + pod $0.59 (= 54 cr, $1.69 GPU, $2.23); director LLM not re-billed: re-runs reuse the cached direction (verified 12-15: identical tokens, 2.4 s stage)",
   "llm_usd": 0.37,
   "rows": 1781,
   "minutes": 147.9,
   "finished_minutes": 147.9,
   "per_finished_min": 0.128,
   "per_finished_min_est": 0.187,
   "hours": {
    "own_engine_pass": 4.1,
    "hosted_go_to_staff_review": 8.2,
    "hosted_go_to_fix_done": 14,
    "upload_to_now": 48.3,
    "note": "own engine 12-13 20:40 -> 12-14 00:47 ET (rejected 06:41); hosted GO 06:49; staff review 15:02; Fix now done 20:47 ET"
   },
   "refused": {
    "hosted_refused_twice": 15,
    "open_engine_rows": 14,
    "rows": [
     204,
     206,
     280,
     315,
     340,
     353,
     465,
     497,
     503,
     536,
     923,
     935,
     947,
     1299
    ],
    "hosted_on_rerun": [
     612
    ],
    "check": "Whisper WER 0-0.08, speaker cosine 0.973-0.986"
   },
   "retakes": {
    "own_engine_rows_discarded": 1781,
    "kaiya_revoices": 33,
    "kaiya_tests": 8,
    "review_fix_gens": 15,
    "review_fixes": 11,
    "fixed": 9,
    "open": [
     521,
     1401
    ]
   },
   "reviewer": "hold -> fix_needed (521 and 1401 still flagged)",
   "human_review_time": "not recorded",
   "challenges": [
    "Own engine v0.1 passed the automated gate but the operator called it 'terrible' (mispronunciations); 1,781 rows discarded",
    "Runway 2,000/24 h cap stalled the narrator render (1,996/2,000 at 09:03 ET)",
    "Hosted filter refused 15 rows twice: 14 voiced on the open engine as a logged exception",
    "Kaia read as KAY-uh or as the letters K-Y: respelled 'Kaiya', 33 rows re-voiced",
    "Reviewer HOLD: 11 lines fixed by re-take, 521 and 1401 still wrong after both seeds",
    "Local PC reaped the offload for low memory twice; C: drive full (ENOSPC on a launch)",
    "A running render cannot write into the room, so interim scenes went to a staff-only preview"
   ],
   "improve": [
    "Human listen on a full scene + rare-word pronunciation check before any engine reaches a room",
    "Lift the 24 h cap (ElevenLabs direct, or our own engine)",
    "Scene-complete room versions during the render",
    "Phoneme check on every name in the Voice DNA lexicon"
   ],
   "actions": [
    {
     "what": "Signature Narrator chosen by blind listen (pick B)",
     "status": "done",
     "when": "2026-12-14"
    },
    {
     "what": "Scene-drop mode in the worker (first live use: Lee to Lucille)",
     "status": "done",
     "when": "2026-12-14"
    },
    {
     "what": "[beat] never sent; per-row re-take seeds; fix_check stage",
     "status": "done",
     "when": "2026-12-14"
    },
    {
     "what": "Voice Engine v0.2 phase 1: lexicon + phoneme verifier + best-of-3",
     "status": "in progress",
     "when": "since 2026-12-14 20:48 ET"
    },
    {
     "what": "Lines 521 and 1401",
     "status": "in progress",
     "when": "open"
    },
    {
     "what": "Questions for the writer on lines 1362 and 1363",
     "status": "planned",
     "when": "internal until sent"
    },
    {
     "what": "ElevenLabs direct as primary (research recommendation)",
     "status": "planned",
     "when": "awaiting operator"
    }
   ]
  },
  {
   "roomId": "s1ayl20dyhb9bpd4g4jk",
   "title": "Lee to Lucille",
   "writer": "Cas Sigers",
   "state": "Held (unreleased, queued)",
   "recorded_usd": 2.3,
   "with_estimate_usd": 2.3,
   "gpu_usd": 1.92,
   "runway_credits": 0,
   "runway_not_recorded": [],
   "llm_usd": 0.38,
   "rows": 1837,
   "minutes": 146.3,
   "finished_minutes": 0,
   "per_finished_min": null,
   "per_finished_min_est": null,
   "hours": {
    "own_engine_pass": 4.1,
    "note": "own engine 12-13 20:40 -> 12-14 00:47 ET; unreleased since"
   },
   "refused": {
    "hosted_refused": 0,
    "open_engine_rows": 1837
   },
   "retakes": {
    "qc_retakes_to_qwen": 51,
    "qc_flagged": 24
   },
   "reviewer": "hold (34 re-render suggestions)",
   "human_review_time": "not recorded",
   "challenges": [
    "Rendered on the same v0.1 engine the operator rejected on I'm Every Woman",
    "Reviewer hold: 34 re-render suggestions, 3 truncated endings, 5 rows dropped by the re-plan check",
    "Title casing differs between copy and script (LEE TO LUCILLE)",
    "Name-consistency and cast-sharing questions in the brief: not found in local records (verify)"
   ],
   "improve": [
    "Re-voice on the chosen engine with Voice DNA",
    "Use scene-drop mode so staff hear finished scenes early"
   ],
   "actions": [
    {
     "what": "Covers v0.1: 3 concepts, operator pick pending",
     "status": "done",
     "when": "2026-12-14"
    },
    {
     "what": "Re-voice after I'm Every Woman",
     "status": "planned",
     "when": "queued"
    },
    {
     "what": "Writer questions (naming, title)",
     "status": "planned",
     "when": "to verify"
    }
   ]
  }
 ],
 "shared_rnd": {
  "usd": 5.12,
  "gpu_usd": 4.32,
  "runway_credits": 80,
  "note": "Foley v0.2 offload, Qwen3 + fallback bake-offs, Voice Engine bake-off v0.2, Voice DNA A/B; Voice Engine v0.2 phase 1 not yet in the ledger"
 },
 "mvp": {
  "recorded_usd": 73.58,
  "with_estimate_usd": 84.58,
  "excluded": [
   "Writers landing film ($4.17 GPU + 34 credits, marketing)",
   "NI masterclass",
   "qwen4 pilot",
   "Runway / Runpod subscriptions and the network volume",
   "Vercel, Blob, Claude agent sessions",
   "Human time (not recorded)"
  ]
 },
 "projection": [
  {
   "path": "Current: Runway -> eleven_v4 (measured)",
   "usd": "$28-35",
   "basis": "I'm Every Woman $27.7 (recorded $16.66 + labelled estimate for unrecorded gens; no new designs) to Bag Lady $35.4 (recorded; 32 new voice designs). Both include failed attempts; a repeat script on the existing voice library should cost less",
   "wall": "1 script per rolling 24 h (2,000 gens)",
   "kind": "measured + estimate"
  },
  {
   "path": "ElevenLabs direct eleven_v4",
   "usd": "~$12",
   "basis": "VOICE_ENGINE_RESEARCH_v0.1 §1.2/3d",
   "wall": "~10-20 min",
   "kind": "estimate"
  },
  {
   "path": "Voice Engine v0.2 (own, bake-off winner)",
   "usd": "~$3-7",
   "basis": "VOICE_ENGINE_RESEARCH_v0.1 §3c: $2-6 GPU + ~$1 pod overhead",
   "wall": "~1-2 h",
   "kind": "estimate"
  },
  {
   "path": "Voice Engine v0.1 (measured, rejected)",
   "usd": "~$1.8",
   "basis": "RUN_2026-12-13_cas_v0.1.md",
   "wall": "~2.4 h on L40S",
   "kind": "measured, failed human listen"
  }
 ],
 "cross_cutting": [
  {
   "c": "Runway quota: 500/day, then Tier 3 2,000 gens / rolling 24 h = about one feature a day",
   "doing": "ElevenLabs direct or Voice Engine v0.2 (decision pending)",
   "status": "in progress"
  },
  {
   "c": "Hosted content filter refuses adult stage directions and comedy",
   "doing": "Refused lines held and flagged; open engine only as an operator-logged exception",
   "status": "done (policy)"
  },
  {
   "c": "Local PC memory and disk (C: at 100%, ~0.5 GB free); offloads reaped",
   "doing": "Light detached finishers; work retained in private Blob; Data Center first",
   "status": "in progress"
  },
  {
   "c": "Release without review: Bag Lady went live at fix_needed",
   "doing": "Guarded release in Console v2: non-hold verdict, full room only, open flags shown",
   "status": "planned (step 2)"
  },
  {
   "c": "Cost attribution: the two biggest room pods are untagged in the GPU ledger; Runway credits per stage not always written",
   "doing": "Tag every pod with job id; worker writes credits for every stage",
   "status": "planned (step 2)"
  }
 ]
};
