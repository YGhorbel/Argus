import re
from typing import AsyncGenerator
from app.services import llm

SYSTEM_PROMPT = (
    "Sales targeting critic. Be brutal, be brief.\n\n"
    "Output EXACTLY:\n\n"
    "## Challenge\n"
    "[2 weaknesses, 1 sentence each]\n\n"
    "## Alternative 1: [label]\n"
    "[1 sentence hypothesis]\n\n"
    "## Alternative 2: [label]\n"
    "[1 sentence hypothesis]\n\n"
    "## Alternative 3: [label]\n"
    "[1 sentence hypothesis]\n\n"
    "Total response: under 150 words. No preamble."
)


async def challenge_hypothesis(hypothesis: str) -> AsyncGenerator[str, None]:
    """Streams the challenge + 3 alternatives as SSE text chunks."""
    async for chunk in llm.stream(
        task="hypothesis",
        system=SYSTEM_PROMPT,
        user=f"My prospecting hypothesis:\n\n{hypothesis}",
    ):
        yield chunk


def extract_alternatives(challenge_response: str) -> list[str]:
    """Parse 3 alternative hypotheses from challenge_response. Returns list of up to 3 strings."""
    pattern = r"##\s+Alternative\s+\d+:[^\n]*\n([\s\S]*?)(?=##\s+Alternative\s+\d+:|$)"
    matches = re.findall(pattern, challenge_response)
    return [m.strip() for m in matches[:3] if m.strip()]
