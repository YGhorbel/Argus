"""
LLM provider abstraction.
Select provider with LLM_PROVIDER env var: "claude" (default) or "ollama_cloud".

Public API:
    complete(task, system, user) -> str
    stream(task, system, user)   -> AsyncGenerator[str, None]

Tasks: "hypothesis", "query", "parse", "scoring"
"""
import asyncio
import threading
import queue as _queue_module
from typing import AsyncGenerator

from app.core.config import get_settings

def _get_ollama_model() -> str:
    return get_settings().ollama_model


# Max output tokens per task — keeps responses tight and inference fast
_TASK_NUM_PREDICT: dict[str, int] = {
    "hypothesis": 300,   # challenge + 3 one-line alternatives
    "query":      800,   # structured search query
    "parse":      3000,  # JSON array of companies
    "scoring":    600,   # score + breakdown JSON
}


# ── Claude ────────────────────────────────────────────────────────────────────

def _claude_client():
    import anthropic
    settings = get_settings()
    return anthropic.Anthropic(api_key=settings.anthropic_api_key)


async def _claude_complete(system: str, user: str) -> str:
    def _sync():
        client = _claude_client()
        msg = client.messages.create(
            model="claude-sonnet-4-6",
            max_tokens=4096,
            system=[{"type": "text", "text": system,
                     "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
        )
        return msg.content[0].text.strip()
    return await asyncio.to_thread(_sync)


async def _claude_stream(system: str, user: str) -> AsyncGenerator[str, None]:
    q: _queue_module.Queue = _queue_module.Queue()

    def _sync():
        client = _claude_client()
        with client.messages.stream(
            model="claude-sonnet-4-6",
            max_tokens=1024,
            system=[{"type": "text", "text": system,
                     "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
        ) as stream:
            for chunk in stream.text_stream:
                q.put(chunk)
        q.put(None)

    t = threading.Thread(target=_sync, daemon=True)
    t.start()

    loop = asyncio.get_event_loop()
    while True:
        chunk = await loop.run_in_executor(None, q.get)
        if chunk is None:
            break
        yield chunk


# ── Ollama Cloud ──────────────────────────────────────────────────────────────

def _ollama_client():
    import ollama
    settings = get_settings()
    return ollama.AsyncClient(
        host=settings.ollama_base_url,
        headers={"Authorization": f"Bearer {settings.ollama_api_key}"},
    )


async def _ollama_complete(task: str, system: str, user: str) -> str:
    client = _ollama_client()
    response = await client.chat(
        model=_get_ollama_model(),
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        think=False,  # disable internal chain-of-thought — cuts TTFT from 30-60s to ~2s
    )
    return response.message.content.strip()


async def _ollama_stream(task: str, system: str, user: str) -> AsyncGenerator[str, None]:
    client = _ollama_client()
    async for part in await client.chat(
        model=_get_ollama_model(),
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        think=False,  # disable internal chain-of-thought — cuts TTFT from 30-60s to ~2s
        stream=True,
    ):
        if part.message and part.message.content:
            yield part.message.content


# ── Public API ────────────────────────────────────────────────────────────────

async def complete(task: str, system: str, user: str) -> str:
    """Non-streaming LLM call. Task routes to the correct model for ollama_cloud."""
    settings = get_settings()
    if settings.llm_provider == "ollama_cloud":
        return await _ollama_complete(task, system, user)
    return await _claude_complete(system, user)


async def stream(task: str, system: str, user: str) -> AsyncGenerator[str, None]:
    """Streaming LLM call. Yields text chunks."""
    settings = get_settings()
    if settings.llm_provider == "ollama_cloud":
        async for chunk in _ollama_stream(task, system, user):
            yield chunk
    else:
        async for chunk in _claude_stream(system, user):
            yield chunk
