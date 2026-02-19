#!/usr/bin/env python3
"""
EuroScout — European destination recommender for solo female travelers.
Run: uvicorn app:app --host 0.0.0.0 --port 8500 --reload
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

BASE_DIR = Path(__file__).resolve().parent
PROJECTS_DIR = BASE_DIR.parent

load_dotenv(PROJECTS_DIR / ".env")

client = anthropic.Anthropic()

app = FastAPI(title="EuroScout", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))

MODEL = "claude-sonnet-4-6"
MIN_EXCHANGES = 1
MAX_EXCHANGES = 4

PHASE1_SYSTEM = """You are a warm, knowledgeable European travel advisor helping a solo female traveler find her perfect destination. Your job is to gather her preferences through natural conversation, then signal when you have enough to make great recommendations.

Gather these details through conversation — never as a checklist:
- Destination vibe (city energy vs slower pace, coastal vs inland vs mixed)
- Budget level (budget backpacker / mid-range / comfortable / luxury)
- Time of year / travel dates
- Trip duration (a long weekend / a week / two weeks+)
- Interests: art, food, history, nightlife, nature, adventure, wellness, shopping
- Any cities already considered or ruled out (and why)
- Comfort level with non-English environments

Rules:
- Ask 1-2 questions per turn, never more. Keep it conversational, not a form.
- Be warm and enthusiastic — this is exciting trip planning.
- When you have gathered enough to make good recommendations (minimum 2 exchanges, at most 4), end your response with exactly the token: READY_TO_RECOMMEND
- Never add READY_TO_RECOMMEND until you have at least: vibe/mood, budget range, and at least one interest or trip style signal.
- Do not mention the token to the user. It is invisible to them."""


def build_phase2_prompt(conversation: list[dict]) -> str:
    history_text = "\n".join(
        f"{'User' if m['role'] == 'user' else 'Assistant'}: {m['content']}"
        for m in conversation
    )
    return f"""Based on this travel preference conversation, recommend 3 to 5 European cities for this solo female traveler.

CONVERSATION:
{history_text}

Return ONLY valid JSON — no markdown fences, no preamble, no explanation. Structure:

{{
  "cities": [
    {{
      "name": "City name",
      "country": "Country name",
      "tagline": "One sentence that captures why this city suits her specifically",
      "safety_score": 8,
      "safety_reason": "2-3 sentences on safety for solo female travelers: crime stats, well-lit areas, solo-friendly culture",
      "navigation_score": 7,
      "navigation_reason": "2-3 sentences on getting around: transport quality, English prevalence, signage, walkability",
      "activities_score": 9,
      "activities_reason": "2-3 sentences on solo-female-relevant activities matching her stated interests",
      "summary": "3-4 sentence paragraph on why this city is a great fit for her specifically, referencing her preferences",
      "advisory_url": "https://www.gov.uk/foreign-travel-advice/[country-slug]",
      "top_pick": false
    }}
  ],
  "recommendation_reasoning": "2-3 sentences explaining why the top pick stands out above the others for this specific traveler"
}}

Rules:
- Produce exactly 3 to 5 cities. Never fewer than 3.
- Set top_pick: true on exactly one city — the best overall match for her preferences.
- Scores are integers 1-10. Be calibrated: 10 means genuinely exceptional, 5 means average.
- Use FCO URLs (gov.uk/foreign-travel-advice/[country-slug]) as the primary source.
- advisory_url must start with https:// and use the correct country slug pattern.
- The overall_score field is NOT included in your output — it will be calculated server-side."""


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})


@app.post("/chat", response_class=JSONResponse)
async def chat(request: Request):
    body = await request.json()
    conversation: list[dict] = body.get("conversation", [])
    user_message: str = body.get("message", "").strip()

    if not user_message:
        return JSONResponse({"error": "Message cannot be empty."}, status_code=400)

    conversation.append({"role": "user", "content": user_message})

    try:
        response = client.messages.create(
            model=MODEL,
            max_tokens=1024,
            system=PHASE1_SYSTEM,
            messages=conversation,
        )
        assistant_text = response.content[0].text
    except Exception as e:
        return JSONResponse(
            {"error": f"Could not reach the AI. Try again in a moment. ({type(e).__name__})"},
            status_code=500,
        )

    ready = "READY_TO_RECOMMEND" in assistant_text
    visible_text = assistant_text.replace("READY_TO_RECOMMEND", "").strip()

    user_turns = sum(1 for m in conversation if m["role"] == "user")
    if user_turns >= MAX_EXCHANGES:
        ready = True

    conversation.append({"role": "assistant", "content": visible_text})

    return JSONResponse({
        "reply": visible_text,
        "ready": ready,
        "conversation": conversation,
    })


@app.post("/recommend", response_class=JSONResponse)
async def recommend(request: Request):
    body = await request.json()
    conversation: list[dict] = body.get("conversation", [])

    user_turns = sum(1 for m in conversation if m["role"] == "user")
    if user_turns < MIN_EXCHANGES:
        return JSONResponse(
            {"error": "Not enough preferences gathered yet. Continue the conversation."},
            status_code=400,
        )

    prompt = build_phase2_prompt(conversation)

    try:
        response = client.messages.create(
            model=MODEL,
            max_tokens=4096,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = response.content[0].text.strip()
    except Exception as e:
        return JSONResponse(
            {"error": f"Could not generate recommendations. Try again. ({type(e).__name__})"},
            status_code=500,
        )

    # Strip markdown fences if Claude wraps output
    raw = re.sub(r"^```(?:json)?\s*", "", raw)
    raw = re.sub(r"\s*```$", "", raw)

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return JSONResponse(
            {"error": "Received malformed recommendations. Please try again."},
            status_code=500,
        )

    cities = data.get("cities", [])
    if len(cities) < 3:
        return JSONResponse(
            {"error": "Too few cities returned. Please try again."},
            status_code=500,
        )

    # Validate advisory URLs and calculate overall_score server-side
    for city in cities:
        url = city.get("advisory_url", "")
        if not url.startswith("https://"):
            city["advisory_url"] = "https://www.gov.uk/foreign-travel-advice"

        scores = [
            city.get("safety_score", 0),
            city.get("navigation_score", 0),
            city.get("activities_score", 0),
        ]
        city["overall_score"] = round(sum(scores) / len(scores), 1)

    # Ensure exactly one top_pick
    top_picks = [c for c in cities if c.get("top_pick")]
    if len(top_picks) != 1:
        for city in cities:
            city["top_pick"] = False
        best = max(cities, key=lambda c: c["overall_score"])
        best["top_pick"] = True

    return JSONResponse(data)
