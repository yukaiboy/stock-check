"""Agent Skill 載入與多專科會診執行引擎（支援 Gemini API 免費額度 ＋ 規則降級模式）。"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

import yaml

from config import GEMINI_API_KEY, GEMINI_MODEL, SKILLS_DIR


def load_skills(skills_dir: Path = SKILLS_DIR) -> list[dict[str, Any]]:
    """自動掃描 skills/*/SKILL.md 並解析 frontmatter 與分析規則內容。"""
    skills: list[dict[str, Any]] = []
    if not skills_dir.exists():
        return skills

    for skill_md in sorted(skills_dir.glob("*/SKILL.md")):
        raw = skill_md.read_text(encoding="utf-8")
        meta: dict[str, Any] = {}
        body = raw

        match = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", raw, flags=re.DOTALL)
        if match:
            try:
                parsed = yaml.safe_load(match.group(1))
                if isinstance(parsed, dict):
                    meta = parsed
            except Exception:
                meta = {}
            body = match.group(2).strip()

        skill_id = str(meta.get("name") or skill_md.parent.name)
        skills.append(
            {
                "id": skill_id,
                "display_name": str(meta.get("display_name") or skill_id),
                "description": str(meta.get("description") or ""),
                "weight": float(meta.get("weight", 0.25)),
                "markets": list(meta.get("markets", ["TW", "US"])),
                "content": body,
                "raw_markdown": raw,
                "path": f"skills/{skill_md.parent.name}/SKILL.md",
            }
        )

    return skills


def _build_response_schema() -> dict[str, Any]:
    """定義 Gemini Structured Output 的嚴格 JSON Schema。"""
    return {
        "type": "object",
        "properties": {
            "overall_score": {"type": "integer", "description": "綜合評分 0 到 100"},
            "signal": {
                "type": "string",
                "enum": ["bullish", "neutral", "bearish"],
                "description": "最終多空傾向",
            },
            "tags": {
                "type": "array",
                "items": {"type": "string"},
                "description": "3 到 5 個繁體中文短標籤，例如：均線多頭、投信連買、乖離偏高",
            },
            "support_price": {"type": "number", "description": "關鍵支撐參考價位"},
            "resistance_price": {"type": "number", "description": "關鍵壓力參考價位"},
            "summary": {
                "type": "string",
                "description": "2 到 3 句繁體中文白話總結，明確說明多空理由與風險提醒",
            },
            "skill_reports": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "skill_id": {"type": "string"},
                        "display_name": {"type": "string"},
                        "score": {"type": "integer"},
                        "signal": {
                            "type": "string",
                            "enum": ["bullish", "neutral", "bearish"],
                        },
                        "comment": {"type": "string"},
                    },
                    "required": ["skill_id", "display_name", "score", "signal", "comment"],
                },
            },
        },
        "required": [
            "overall_score",
            "signal",
            "tags",
            "support_price",
            "resistance_price",
            "summary",
            "skill_reports",
        ],
    }


def _build_prompt(
    snapshot: dict[str, Any],
    news_items: list[dict[str, str]],
    skills: list[dict[str, Any]],
    market_regime: dict[str, Any] | None = None,
) -> tuple[str, str]:
    """組合系統指令（注入所有專科 SKILL.md）與個股資料輸入。"""
    skill_blocks = []
    for sk in skills:
        skill_blocks.append(
            f"=== 專科 Skill：{sk['display_name']} (id: {sk['id']}, 權重: {sk['weight']}) ===\n"
            f"{sk['content']}"
        )

    system_instruction = (
        "你是一個由多位專科 Agent Skill 組成的多角度股票分析團隊。\n"
        "請嚴格遵守下方每個專科 SKILL.md 的分析準則與評分標準，分別獨立產出各專科的評分與觀點，"
        "最後依照權重與風險控管原則彙整出綜合評分（0～100）、多空訊號、關鍵支撐與壓力價位以及白話總結。\n"
        "所有文字一律使用繁體中文（台灣股市用語），不可捏造未提供的數據或新聞。\n\n"
        + "\n\n".join(skill_blocks)
    )

    news_text = (
        "\n".join(f"- [{n.get('source', '新聞')}] {n['title']}" for n in news_items)
        if news_items
        else "（近期無顯著新聞資料）"
    )

    data_payload = {
        "symbol": snapshot["symbol"],
        "name": snapshot["name"],
        "market": snapshot["market"],
        "sector": snapshot.get("sector"),
        "date": snapshot["date"],
        "price": {
            "close": snapshot["close"],
            "pct_1d": snapshot.get("pct_1d"),
            "pct_5d": snapshot.get("pct_5d"),
            "pct_20d": snapshot.get("pct_20d"),
            "high20": snapshot.get("high20"),
            "low20": snapshot.get("low20"),
            "high60": snapshot.get("high60"),
            "low60": snapshot.get("low60"),
        },
        "indicators": {
            "ma5": snapshot.get("ma5"),
            "ma10": snapshot.get("ma10"),
            "ma20": snapshot.get("ma20"),
            "ma60": snapshot.get("ma60"),
            "ma120": snapshot.get("ma120"),
            "ma_alignment": snapshot.get("ma_alignment"),
            "bias20_pct": snapshot.get("bias20"),
            "vol_ratio": snapshot.get("vol_ratio"),
            "rsi14": snapshot.get("rsi14"),
            "k9": snapshot.get("k9"),
            "d9": snapshot.get("d9"),
            "macd_dif": snapshot.get("macd_dif"),
            "macd_dea": snapshot.get("macd_dea"),
            "macd_hist": snapshot.get("macd_hist"),
            "macd_golden_cross": snapshot.get("macd_golden_cross"),
            "kd_golden_cross": snapshot.get("kd_golden_cross"),
            "breakout_20d": snapshot.get("breakout_20d"),
        },
        "chips_tw_lots": {
            "foreign_net": snapshot.get("foreign_net"),
            "trust_net": snapshot.get("trust_net"),
            "dealer_net": snapshot.get("dealer_net"),
            "inst_total": snapshot.get("inst_total"),
            "foreign_streak_days": snapshot.get("foreign_streak"),
            "trust_streak_days": snapshot.get("trust_streak"),
        },
        "fundamentals": {
            "pe_ratio": snapshot.get("pe_ratio"),
            "pb_ratio": snapshot.get("pb_ratio"),
            "dividend_yield_pct": snapshot.get("dividend_yield"),
        },
        "dynamic_chip": {
            "chip_conc_90_pct": snapshot.get("chip_conc_90"),
            "winner_ratio_pct": snapshot.get("winner_ratio"),
            "turnover_rate_pct": snapshot.get("turnover_rate"),
            "avg_turnover_60d_pct": snapshot.get("avg_turnover_60d"),
            "decay_k": snapshot.get("decay_k"),
            "penetration_ratio": snapshot.get("penetration_ratio"),
            "pct_30d": snapshot.get("pct_30d"),
            "vwma5": snapshot.get("vwma5"),
            "vwma13": snapshot.get("vwma13"),
            "vwma34": snapshot.get("vwma34"),
            "vwma_breakout": snapshot.get("vwma_breakout"),
            "chip_stage": snapshot.get("chip_stage"),
        },
        "multi_timeframe": {
            "month_trend": snapshot.get("mtf_month_trend"),
            "week_state": snapshot.get("mtf_week_state"),
            "day_trigger": snapshot.get("mtf_day_trigger"),
            "resonance": snapshot.get("mtf_resonance"),
            "mtf_score": snapshot.get("mtf_score"),
            "tactical_stop_price": snapshot.get("mtf_stop_price"),
        },
        "matched_quant_strategies": snapshot.get("matched_strategies", []),
        "market_regime": market_regime or {},
    }

    user_input = (
        f"請針對以下個股資料進行多專科 Skill 會診（必須為以下每個 skill_id 產出對應的 skill_reports）："
        f"{[sk['id'] for sk in skills]}\n\n"
        f"【個股量化與籌碼數據】\n{json.dumps(data_payload, ensure_ascii=False, indent=2)}\n\n"
        f"【近期新聞標題】\n{news_text}"
    )
    return system_instruction, user_input


def _score_to_signal(score: int) -> str:
    if score >= 65:
        return "bullish"
    if score <= 42:
        return "bearish"
    return "neutral"


def fallback_rule_analysis(
    snapshot: dict[str, Any],
    news_items: list[dict[str, str]],
    skills: list[dict[str, Any]],
    market_regime: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """無 GEMINI_API_KEY 或限流時的本地規則降級會診，確保輸出結構完全一致。"""
    close = snapshot["close"]
    ma20 = snapshot.get("ma20") or close
    ma60 = snapshot.get("ma60") or close
    rsi = snapshot.get("rsi14") or 50.0
    vol_ratio = snapshot.get("vol_ratio") or 1.0
    bias20 = snapshot.get("bias20") or 0.0
    low20 = snapshot.get("low20") or round(close * 0.94, 2)
    high60 = snapshot.get("high60") or round(close * 1.08, 2)

    # 1. 趨勢與動能分數
    trend_score = 55
    if snapshot.get("ma_alignment") == "bullish":
        trend_score += 22
    elif snapshot.get("ma_alignment") == "bearish":
        trend_score -= 22
    if snapshot.get("breakout_20d"):
        trend_score += 10
    if snapshot.get("macd_golden_cross"):
        trend_score += 8
    if snapshot.get("kd_golden_cross") and (snapshot.get("k9") or 50) < 45:
        trend_score += 8
    trend_score = max(15, min(95, trend_score))

    # 2. 籌碼與資金流分數
    chip_score = 55
    if snapshot["market"] == "TW" and snapshot.get("inst_total") is not None:
        inst = snapshot["inst_total"]
        if inst > 500:
            chip_score += 20
        elif inst > 0:
            chip_score += 10
        elif inst < -500:
            chip_score -= 20
        if (snapshot.get("trust_streak") or 0) >= 2:
            chip_score += 12
        if (snapshot.get("foreign_streak") or 0) >= 3:
            chip_score += 10
        chip_comment = (
            f"三大法人最新合計 {inst:+d} 張（外資連買/賣 {snapshot.get('foreign_streak', 0)} 天、"
            f"投信連買/賣 {snapshot.get('trust_streak', 0)} 天），籌碼動能"
            f"{'偏向多方吸籌' if chip_score >= 68 else '偏向中性觀望' if chip_score >= 45 else '偏向保守撤出'}。"
        )
    else:
        if vol_ratio >= 1.3 and (snapshot.get("pct_1d") or 0) > 0:
            chip_score += 18
        elif vol_ratio >= 1.5 and (snapshot.get("pct_1d") or 0) < 0:
            chip_score -= 15
        chip_comment = (
            f"量能比為 {vol_ratio:.2f} 倍（收盤漲跌 {snapshot.get('pct_1d') or 0:+.2f}%），"
            f"以量價資金流判讀目前呈現{'積極承接' if chip_score >= 68 else '量能平穩' if chip_score >= 45 else '放量承壓'}。"
        )
    chip_score = max(15, min(95, chip_score))

    # 3. 新聞與題材分數
    news_score = 52
    news_comment = (
        f"近期收錄 {len(news_items)} 則相關新聞，建議點選下方新聞列表確認題材與財報動態。"
        if news_items
        else "近期無顯著重大新聞，維持中性評估。"
    )

    # 4. 風險控管分數（中性 55 起點 ＋ 支撐加分 ＋ 大盤環境濾網）
    risk_score = 55
    if bias20 > 12:
        risk_score -= 20
        risk_note = f"目前月線乖離達 {bias20:+.1f}%，短線偏熱勿過度追高。"
    elif bias20 < -10:
        risk_score -= 12
        risk_note = f"目前低於月線 {bias20:.1f}%，須留意止跌確認與接刀風險。"
    elif 0 <= bias20 <= 6 and snapshot.get("ma_alignment") != "bearish":
        if close >= ma20 and close >= ma60:
            risk_score += 10
            risk_note = f"月線乖離 {bias20:+.1f}% 健康且站穩月季線支撐，盈虧比佳（防守參考 {min(ma20, low20):.2f}）。"
        else:
            risk_score += 7
            risk_note = f"月線乖離 {bias20:+.1f}% 健康且回測月線有守，防守參考 {min(ma20, low20):.2f}。"
    else:
        risk_note = f"月線乖離 {bias20:+.1f}% 處於中性區間，防守參考 {min(ma20, low20):.2f}。"

    if snapshot.get("ma_alignment") == "bearish":
        risk_score -= 15

    # 大盤環境濾網（加權指數跌破 MA20 扣 10 分、VIX > 25 扣 8 分）
    regime = market_regime or {}
    regime_warnings: list[str] = []
    if regime.get("tw_below_ma20"):
        risk_score -= 10
        regime_warnings.append("加權跌破月線")
    vix_val = regime.get("vix_close")
    if isinstance(vix_val, (int, float)) and vix_val > 25:
        risk_score -= 8
        regime_warnings.append(f"VIX={vix_val:.1f}>25")
    if regime_warnings:
        risk_note = f"【大盤逆風警戒：{'、'.join(regime_warnings)}】{risk_note}"

    risk_score = max(15, min(92, risk_score))

    # 5. 基本面估值分數
    pe = snapshot.get("pe_ratio")
    pb = snapshot.get("pb_ratio")
    dy = snapshot.get("dividend_yield")
    if pe is None and pb is None and dy is None:
        fund_score = 50
        fund_comment = "目前無公開估值數據（可能為 ETF 或資料暫缺），維持中性評估。"
    else:
        fund_score = 58
        parts = []
        if pe is not None:
            parts.append(f"本益比 {pe:.1f} 倍")
            if 0 < pe <= 15:
                fund_score += 18
            elif 15 < pe <= 25:
                fund_score += 8
            elif pe > 40:
                fund_score -= 16
        if dy is not None:
            parts.append(f"殖利率 {dy:.2f}%")
            if dy >= 4.5:
                fund_score += 15
            elif dy >= 2.5:
                fund_score += 6
        if pb is not None:
            parts.append(f"PB {pb:.2f} 倍")
            if 0 < pb <= 1.2:
                fund_score += 8
        fund_score = max(15, min(95, fund_score))
        fund_comment = (
            f"目前{'、'.join(parts)}，整體估值處於"
            f"{'具安全邊際的合理偏低區' if fund_score >= 72 else '合理區間' if fund_score >= 52 else '偏貴需靠動能支撐區'}。"
        )

    # 6. 動態籌碼與吸籌分析師分數
    c90 = snapshot.get("chip_conc_90")
    wr = snapshot.get("winner_ratio")
    pen = snapshot.get("penetration_ratio")
    dk = snapshot.get("decay_k") or 1.0
    stage = snapshot.get("chip_stage", "neutral")
    if c90 is None or wr is None:
        dc_score = 50
        dc_comment = "動態籌碼數據暫缺，維持中性評估。"
    else:
        dc_score = 55
        if c90 < 10.0:
            dc_score += 18
        elif c90 <= 14.0:
            dc_score += 8
        elif c90 > 22.0:
            dc_score -= 10
        if 70.0 <= wr <= 92.0 and (snapshot.get("pct_30d") or 0) <= 20.0:
            dc_score += 12
        if pen is not None and pen >= 3.0 and (snapshot.get("pct_1d") or 0) > 0:
            dc_score += 12
        if snapshot.get("vwma_breakout"):
            dc_score += 10
        if stage == "distribution":
            dc_score -= 30
        dc_score = max(15, min(95, dc_score))
        stage_label = {
            "accumulation": "低位吸籌蓄勢",
            "breakout": "真控盤突破觀察",
            "distribution": "高位放量派發警戒",
            "neutral": "籌碼中性整理",
        }.get(stage, "籌碼中性整理")
        pen_str = f"{pen:.2f}" if pen is not None else "N/A"
        dc_comment = (
            f"階段判讀：{stage_label}。套用衰減係數 k={dk} 測得 90% 集中度 {c90:.1f}%、"
            f"獲利盤 {wr:.1f}%、籌碼穿透率 {pen_str}"
            f"{'，且出現 VWMA(5/13/34) 粘合突破訊號。' if snapshot.get('vwma_breakout') else '。'}"
        )

    # 7. 多週期共振分析師分數（波段三屏：月 K 戰略 → 週 K 戰役 → 日 K 戰術）
    mtf_score = int(snapshot.get("mtf_score") or 55)
    m_label = {"bull": "多頭大潮", "bear": "空頭逆潮", "neutral": "箱體整理"}.get(
        str(snapshot.get("mtf_month_trend") or "neutral"), "箱體整理"
    )
    w_label = {
        "pullback_ready": "縮量良性回踩就位",
        "overextended": "遠離均線追高警戒",
        "weak": "週線破位偏空",
        "neutral": "週線震盪整理",
    }.get(str(snapshot.get("mtf_week_state") or "neutral"), "週線震盪整理")
    d_label = {
        "trigger_bull": "止跌二次確認觸發",
        "breakdown": "日線破位走空",
        "waiting": "回調釋放中（鷹式等待）",
        "neutral": "日線中性整理",
    }.get(str(snapshot.get("mtf_day_trigger") or "neutral"), "日線中性整理")
    mtf_stop = snapshot.get("mtf_stop_price")
    stop_hint = f"；戰術結構防守參考 {mtf_stop}（嚴禁虧損中升級週期）。" if mtf_stop else "。"
    mtf_comment = f"月 K 戰略【{m_label}】、週 K 戰役【{w_label}】、日 K 戰術【{d_label}】{stop_hint}"

    by_id = {
        "trend-momentum": (
            trend_score,
            f"收盤 {close}，均線呈現{snapshot.get('ma_alignment')}結構，RSI(14)={rsi:.1f}、量比 {vol_ratio:.2f} 倍。",
        ),
        "dynamic-chip": (dc_score, dc_comment),
        "multi-timeframe": (mtf_score, mtf_comment),
        "chip-flow": (chip_score, chip_comment),
        "news-sentiment": (news_score, news_comment),
        "fundamental-value": (fund_score, fund_comment),
        "risk-manager": (risk_score, risk_note),
    }

    reports = []
    weighted_sum = 0.0
    total_w = 0.0
    for sk in skills:
        sc, cmt = by_id.get(sk["id"], (55, "依最新數據維持中性評估。"))
        w = float(sk.get("weight", 0.25))
        weighted_sum += sc * w
        total_w += w
        reports.append(
            {
                "skill_id": sk["id"],
                "display_name": sk["display_name"],
                "score": sc,
                "signal": _score_to_signal(sc),
                "comment": cmt,
            }
        )

    overall = int(round(weighted_sum / total_w)) if total_w > 0 else 55
    tags = list(snapshot.get("matched_strategies", []))[:3]
    if snapshot.get("ma_alignment") == "bullish" and "均線多頭" not in tags:
        tags.append("均線多頭")
    if bias20 > 12:
        tags.append("乖離偏高")
    if regime_warnings and "大盤逆風警戒" not in tags:
        tags.append("大盤逆風警戒")
    if not tags:
        tags = ["盤整觀察"]

    support_price = round(min(ma20, close) if ma20 <= close else low20, 2)
    resistance_price = round(max(high60, close * 1.03), 2)

    return {
        "mode": "rule_fallback",
        "model": "rule-engine",
        "overall_score": overall,
        "signal": _score_to_signal(overall),
        "tags": tags[:5],
        "support_price": support_price,
        "resistance_price": resistance_price,
        "summary": (
            f"{snapshot['name']}({snapshot['symbol']}) 綜合評分 {overall} 分。"
            f"收盤 {close}（MA20={ma20:.2f}、MA60={ma60:.2f}、RSI={rsi:.1f}），{risk_note}"
        ),
        "skill_reports": reports,
    }


def analyze_stock_with_skills(
    snapshot: dict[str, Any],
    news_items: list[dict[str, str]],
    skills: list[dict[str, Any]],
    skip_ai: bool = False,
    market_regime: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """對單檔個股執行多專科 Agent Skill 會診（優先 Gemini API，否則降級為規則引擎）。"""
    applicable_skills = [
        sk for sk in skills if snapshot["market"] in sk.get("markets", ["TW", "US"])
    ] or skills

    if skip_ai or not GEMINI_API_KEY:
        return fallback_rule_analysis(snapshot, news_items, applicable_skills, market_regime=market_regime)

    try:
        from google import genai

        client = genai.Client(api_key=GEMINI_API_KEY)
        system_instruction, user_input = _build_prompt(
            snapshot, news_items, applicable_skills, market_regime=market_regime
        )

        interaction = client.interactions.create(
            model=GEMINI_MODEL,
            system_instruction=system_instruction,
            input=user_input,
            store=False,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": _build_response_schema(),
            },
        )
        raw_text = (interaction.output_text or "").strip()
        parsed = json.loads(raw_text)
        parsed["mode"] = "gemini_agent"
        parsed["model"] = GEMINI_MODEL
        return parsed
    except Exception as exc:
        print(f"[SkillRunner] {snapshot['symbol']} Gemini 呼叫失敗，自動降級規則評估：{exc}")
        return fallback_rule_analysis(snapshot, news_items, applicable_skills, market_regime=market_regime)


def batch_analyze_candidates(
    candidates: list[dict[str, Any]],
    news_map: dict[str, list[dict[str, str]]],
    skills: list[dict[str, Any]],
    skip_ai: bool = False,
    rate_limit_sleep: float = 2.0,
    market_regime: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """批次對候選股進行多專科 Skill 會診並依最終綜合評分排序。"""
    results: list[dict[str, Any]] = []
    for idx, cand in enumerate(candidates):
        sym = cand["symbol"]
        news_items = news_map.get(sym, [])
        analysis = analyze_stock_with_skills(
            cand, news_items, skills, skip_ai=skip_ai, market_regime=market_regime
        )
        enriched = dict(cand)
        enriched["news"] = news_items
        enriched["ai_analysis"] = analysis
        results.append(enriched)

        if not skip_ai and GEMINI_API_KEY and idx < len(candidates) - 1:
            time.sleep(rate_limit_sleep)

    results.sort(
        key=lambda x: (
            (x.get("ai_analysis") or {}).get("overall_score", 0),
            x.get("quant_score", 0),
        ),
        reverse=True,
    )
    return results
