#!/usr/bin/env python3
"""
Generate Vietnamese audio clips (.mp3) for MATogetHer Preschool (Lớp Mầm)
using Microsoft Edge TTS (vi-VN-HoaiMyNeural).

Usage:
  python gen_audio.py                 # Generate all 34 clips into ./audio/
  python gen_audio.py welcome win     # Regenerate only specific keys
"""

import asyncio
import sys
from pathlib import Path

import edge_tts

VOICE = "vi-VN-HoaiMyNeural"
RATE = "-4%"
PITCH = "+2Hz"
OUT_DIR = Path(__file__).resolve().parent / "audio"

CLIPS: dict[str, str] = {
    # 11 số đếm (0 -> 10)
    "0": "không",
    "1": "một",
    "2": "hai",
    "3": "ba",
    "4": "bốn",
    "5": "năm",
    "6": "sáu",
    "7": "bảy",
    "8": "tám",
    "9": "chín",
    "10": "mười",
    # 6 tên trò chơi
    "game_learn": "Bảng số từ không đến mười",
    "game_listen": "Nghe tìm số",
    "game_count": "Chạm đếm hình",
    "game_bubble": "Bong bóng số",
    "game_match": "Ghép số và hình",
    "game_train": "Đoàn tàu số",
    # 17 câu khung & phản hồi
    "voice_on": "Đã bật giọng đọc tiếng Việt!",
    "welcome": "Chào Tôm! Hôm nay mình cùng chơi với các con số nhé!",
    "zero_empty": "Số không. Không có quả nào!",
    "find": "Bé hãy tìm số",
    "bubble": "Bé hãy đập vỡ bong bóng số",
    "this_is": "Đây là số",
    "count_prompt": "Bé hãy chạm vào từng hình để đếm nhé!",
    "count_retry": "Bé thử chạm vào từng hình để đếm lại nhé!",
    "match_prompt": "Bé hãy nối số với nhóm hình nhé!",
    "match_hint": "Đếm xem có mấy hình nhé!",
    "match_wrong": "Chưa khớp rồi, bé đếm lại nhé!",
    "train_prompt": "Đoàn tàu còn thiếu toa số mấy nhỉ?",
    "train_wrong": "Chưa phải toa này, bé đếm lại từ đầu tàu nhé!",
    "train_go": "Đúng rồi! Tàu chạy thôi!",
    "correct": "Đúng rồi! Giỏi quá!",
    "wrong": "Chưa đúng rồi, bé thử lại nhé!",
    "win": "Hoan hô! Bé Tôm giỏi quá!",
}


async def generate_one(sem: asyncio.Semaphore, key: str, text: str) -> tuple[str, int]:
    out_path = OUT_DIR / f"{key}.mp3"
    async with sem:
        last_err = None
        for attempt in range(1, 4):
            try:
                comm = edge_tts.Communicate(text=text, voice=VOICE, rate=RATE, pitch=PITCH)
                await comm.save(str(out_path))
                size = out_path.stat().st_size if out_path.exists() else 0
                if size <= 1024:
                    raise RuntimeError(f"Generated file too small ({size} bytes)")
                print(f"[OK] {key}.mp3 ({size:,} bytes) <- {text}")
                return key, size
            except Exception as exc:
                last_err = exc
                print(f"[RETRY {attempt}/3] {key}.mp3: {exc}", file=sys.stderr)
                await asyncio.sleep(1.0 * attempt)
        raise RuntimeError(f"Failed to generate {key}.mp3: {last_err}")


async def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    requested = sys.argv[1:]
    if requested:
        unknown = [k for k in requested if k not in CLIPS]
        if unknown:
            print(f"Unknown keys: {', '.join(unknown)}", file=sys.stderr)
            return 1
        targets = [(k, CLIPS[k]) for k in requested]
    else:
        targets = list(CLIPS.items())

    sem = asyncio.Semaphore(4)
    results = await asyncio.gather(*(generate_one(sem, k, t) for k, t in targets))
    total_bytes = sum(sz for _, sz in results)
    print(f"\nDone: {len(results)}/{len(targets)} files in {OUT_DIR} ({total_bytes / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
