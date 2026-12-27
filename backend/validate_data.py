"""盤後資料完整度防呆保護閘門（避免抓檔異常或家數驟降時覆蓋線上正常資料）。"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

MIN_TW_STOCKS = 1500
MIN_INDICES_COUNT = 5
MIN_SKILLS_COUNT = 7

REQUIRED_FILES = [
    "meta.json",
    "screener.json",
    "daily_picks.json",
    "skills_manifest.json",
    "indices.json",
]


def validate_data_dir(
    data_dir: Path,
    min_tw_stocks: int = MIN_TW_STOCKS,
    min_indices: int = MIN_INDICES_COUNT,
    min_skills: int = MIN_SKILLS_COUNT,
) -> dict[str, Any]:
    """檢驗指定資料目錄是否完整，若發現異常則拋出 ValueError 中止部署。"""
    loaded: dict[str, Any] = {}
    for fname in REQUIRED_FILES:
        fpath = data_dir / fname
        if not fpath.exists():
            raise ValueError(f"缺少必要資料檔：{fpath}")
        try:
            loaded[fname] = json.loads(fpath.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"資料檔 JSON 格式毀損 ({fname})：{exc}") from exc

    meta = loaded["meta.json"]
    screener = loaded["screener.json"]
    skills = loaded["skills_manifest.json"].get("skills", [])
    indices_raw = loaded["indices.json"]
    indices_list = indices_raw.get("indices", indices_raw) if isinstance(indices_raw, dict) else indices_raw

    if not isinstance(screener, list):
        raise ValueError("screener.json 內容必須為陣列")
    if len(skills) < min_skills:
        raise ValueError(f"Agent Skills 數量異常：{len(skills)} < {min_skills}")

    tw_count = sum(1 for s in screener if isinstance(s, dict) and s.get("market") == "TW")
    indices_count = len(indices_list) if isinstance(indices_list, list) else 0
    demo_mode = bool(meta.get("demo_mode"))

    if not demo_mode:
        if tw_count < min_tw_stocks:
            raise ValueError(
                f"台股快照家數異常過低（{tw_count} < {min_tw_stocks}），中止部署以保留線上昨日正常資料"
            )
        if indices_count < min_indices:
            raise ValueError(
                f"關鍵指數數量異常過低（{indices_count} < {min_indices}），中止部署以保留線上昨日正常資料"
            )

    return {
        "total_stocks": len(screener),
        "tw_stocks": tw_count,
        "indices_count": indices_count,
        "skills_count": len(skills),
        "demo_mode": demo_mode,
        "updated_at": meta.get("updated_at"),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Stock-Check 盤後資料完整度防呆保護閘門")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path("frontend/public/data"),
        help="待驗證資料目錄路徑",
    )
    args = parser.parse_args()
    try:
        summary = validate_data_dir(args.data_dir)
        print(
            f"[Data Gate OK] tw={summary['tw_stocks']}, total={summary['total_stocks']}, "
            f"indices={summary['indices_count']}, skills={summary['skills_count']}, "
            f"updated={summary['updated_at']}"
        )
        return 0
    except ValueError as err:
        print(f"[Data Gate BLOCKED] {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
