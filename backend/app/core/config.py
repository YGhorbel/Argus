from pathlib import Path
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    anthropic_api_key: str = ""
    linkup_api_key: str = ""
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/prospector_ai"

    llm_provider: str = "claude"
    ollama_api_key: str = ""
    ollama_base_url: str = "https://ollama.com"
    ollama_model: str = "kimi-k2.6:cloud"

    model_config = SettingsConfigDict(env_file=str(_ENV_FILE), extra="ignore")


@lru_cache()
def get_settings() -> Settings:
    return Settings()
